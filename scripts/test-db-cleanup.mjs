// Removes rows left behind by a crashed database scope test run.
//
//   npm run test:db:cleanup                 dry run: lists what it would delete
//   npm run test:db:cleanup -- --execute    deletes exactly that (needs ALLOW_DB_TESTS=true in the shell)
//
// PowerShell, for real:
//   $env:ALLOW_DB_TESTS="true"; npm run test:db:cleanup -- --execute; Remove-Item Env:ALLOW_DB_TESTS
//
// A row qualifies only if it matches BOTH fake patterns:
// - a team qualifies when its name starts with "zz-test-" AND every one of
//   its members has an email that starts with "zz-test-" and ends in
//   "@example.test" (a team with any real-looking member is left alone and
//   reported),
// - members, rate changes, team history and retired slugs qualify only as
//   children of a qualifying team,
// - a client (streaming_signups) or contact message qualifies only when its
//   business name starts with "ZZ TEST" AND its email is a fake one (stage 2
//   on). A qualifying team with any client or message that isn't fake is left
//   alone and reported. A client's payments, ownership history, history and
//   notes go with it.
// Rows are deleted by id, children first. Never truncates, never deletes by
// pattern alone, and only touches these dioshift-web tables:
// signup_payments, signup_activity, signup_notes, signup_assignments,
// streaming_signups, contact_messages, reseller_activity,
// reseller_rate_changes, reseller_slug_history, reseller_members,
// reseller_teams.
//
// See docs/plans/teams-and-reps.md, section 9.6.

import { existsSync, readFileSync } from "node:fs";
import { parseEnv } from "node:util";
import { createClient } from "@supabase/supabase-js";

const TEAM_PREFIX = "zz-test-";
const isFakeEmail = (email) => typeof email === "string" && email.startsWith("zz-test-") && email.endsWith("@example.test");
const isFakeTeamName = (name) => typeof name === "string" && name.startsWith(TEAM_PREFIX);
const isFakeBusiness = (name) => typeof name === "string" && name.startsWith("ZZ TEST");
const isFakeClient = (row) => isFakeBusiness(row.business_name) && isFakeEmail(row.email);
const missingTable = (error) => /does not exist|schema cache|column .* does not exist/i.test(error?.message ?? "");

const execute = process.argv.includes("--execute");

if (existsSync(".env.local") && "ALLOW_DB_TESTS" in parseEnv(readFileSync(".env.local", "utf8"))) {
  console.error("Remove ALLOW_DB_TESTS from .env.local. It must only ever be set in the shell for one run.");
  process.exit(1);
}
if (execute && process.env.ALLOW_DB_TESTS !== "true") {
  console.error('Refusing to delete: set ALLOW_DB_TESTS=true in your shell for this run. PowerShell: $env:ALLOW_DB_TESTS="true"; npm run test:db:cleanup -- --execute; Remove-Item Env:ALLOW_DB_TESTS');
  process.exit(1);
}

const url = process.env.SUPABASE_URL?.trim();
const key = process.env.SUPABASE_SECRET_KEY?.trim();
if (!url || !key) {
  console.error("SUPABASE_URL and SUPABASE_SECRET_KEY must be set (.env.local).");
  process.exit(1);
}
const db = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
const projectRef = new URL(url).hostname.split(".")[0];

const CHUNK = 100;
const chunks = (items) => {
  const out = [];
  for (let i = 0; i < items.length; i += CHUNK) out.push(items.slice(i, i + CHUNK));
  return out;
};

async function select(table, columns, column, values, { optional = false } = {}) {
  const rows = [];
  for (const batch of chunks(values)) {
    const { data, error } = await db.from(table).select(columns).in(column, batch);
    if (error) {
      // A table or column from a later stage that isn't there yet: nothing to clean up in it.
      if (optional && missingTable(error)) return [];
      throw new Error(`${table}: ${error.message}`);
    }
    rows.push(...(data ?? []));
  }
  return rows;
}

/** Fake clients and messages matched by both patterns (business name and email). */
async function fakeByPattern(table) {
  const { data, error } = await db.from(table).select("id, business_name, email").like("business_name", "ZZ TEST%");
  if (error) throw new Error(`${table}: ${error.message}`);
  return (data ?? []).filter(isFakeClient);
}

async function main() {
  console.log(`Supabase project: ${projectRef}`);
  console.log(execute ? "Mode: EXECUTE (deleting)" : "Mode: dry run (nothing is deleted)");
  console.log("");

  const { data: candidates, error } = await db.from("reseller_teams").select("id, name").like("name", `${TEAM_PREFIX}%`);
  if (error) {
    if (/does not exist|schema cache/i.test(error.message)) {
      console.log("The teams tables don't exist yet. Nothing to clean up.");
      return;
    }
    throw new Error(error.message);
  }

  const teams = (candidates ?? []).filter((t) => isFakeTeamName(t.name));
  const members = teams.length ? await select("reseller_members", "id, team_id, email", "team_id", teams.map((t) => t.id)) : [];

  // Clients and messages in those teams (stage 2 on; none before the stage 2 SQL).
  const candidateIds = teams.map((t) => t.id);
  const [teamClients, teamMessages] = await Promise.all([
    candidateIds.length ? select("streaming_signups", "id, team_id, business_name, email", "team_id", candidateIds, { optional: true }) : [],
    candidateIds.length ? select("contact_messages", "id, team_id, business_name, email", "team_id", candidateIds, { optional: true }) : [],
  ]);

  const qualifying = [];
  for (const team of teams) {
    const its = members.filter((m) => m.team_id === team.id);
    const real = its.filter((m) => !isFakeEmail(m.email));
    if (real.length) {
      console.log(`Leaving alone: team "${team.name}" has members that aren't fake: ${real.map((m) => m.email).join(", ")}`);
      continue;
    }
    const realClients = [...teamClients, ...teamMessages].filter((r) => r.team_id === team.id && !isFakeClient(r));
    if (realClients.length) {
      console.log(`Leaving alone: team "${team.name}" has clients or messages that aren't fake: ${realClients.map((r) => r.business_name).join(", ")}`);
      continue;
    }
    qualifying.push({ team, members: its });
  }

  const teamIds = qualifying.map((q) => q.team.id);
  const memberIds = qualifying.flatMap((q) => q.members.map((m) => m.id));
  const [activity, rates, slugs] = await Promise.all([
    teamIds.length ? select("reseller_activity", "id", "team_id", teamIds) : [],
    teamIds.length ? select("reseller_rate_changes", "id", "team_id", teamIds) : [],
    memberIds.length ? select("reseller_slug_history", "slug", "member_id", memberIds) : [],
  ]);

  // Fake clients and messages: those in qualifying teams, plus any matching both patterns (House, or moved to House).
  const signupIds = new Set([
    ...teamClients.filter((r) => teamIds.includes(r.team_id)).map((r) => r.id),
    ...(await fakeByPattern("streaming_signups")).map((r) => r.id),
  ]);
  const messageIds = new Set([
    ...teamMessages.filter((r) => teamIds.includes(r.team_id)).map((r) => r.id),
    ...(await fakeByPattern("contact_messages")).map((r) => r.id),
  ]);
  const signupList = [...signupIds];
  const [payments, signupActivity, notes, assignments] = await Promise.all(
    ["signup_payments", "signup_activity", "signup_notes", "signup_assignments"].map((table) =>
      signupList.length ? select(table, "id", "signup_id", signupList, { optional: true }) : [],
    ),
  );

  // Children first: payments block deleting a client, and clients and messages block deleting a team.
  const plan = [
    ["signup_payments", "id", payments.map((r) => r.id)],
    ["signup_activity", "id", signupActivity.map((r) => r.id)],
    ["signup_notes", "id", notes.map((r) => r.id)],
    ["signup_assignments", "id", assignments.map((r) => r.id)],
    ["streaming_signups", "id", signupList],
    ["contact_messages", "id", [...messageIds]],
    ["reseller_activity", "id", activity.map((r) => r.id)],
    ["reseller_rate_changes", "id", rates.map((r) => r.id)],
    ["reseller_slug_history", "slug", slugs.map((r) => r.slug)],
    ["reseller_members", "id", memberIds],
    ["reseller_teams", "id", teamIds],
  ];

  if (qualifying.length) {
    console.log("Teams:");
    for (const q of qualifying) console.log(`  ${q.team.name} (${q.members.length} members: ${q.members.map((m) => m.email).join(", ")})`);
    console.log("");
  }
  console.log("Rows:");
  for (const [table, , keys] of plan) console.log(`  ${table}: ${keys.length}`);

  const total = plan.reduce((n, [, , keys]) => n + keys.length, 0);
  if (total === 0) {
    console.log("\nNothing left from test runs.");
    return;
  }
  if (!execute) {
    console.log("\nDry run. To delete exactly these rows: npm run test:db:cleanup -- --execute (with ALLOW_DB_TESTS=true in the shell).");
    return;
  }

  let failed = false;
  for (const [table, column, keys] of plan) {
    try {
      let deleted = 0;
      for (const batch of chunks(keys)) {
        const { data, error: delError } = await db.from(table).delete().in(column, batch).select(column);
        if (delError) throw new Error(delError.message);
        deleted += data?.length ?? 0;
      }
      console.log(`Deleted ${deleted} from ${table}`);
    } catch (err) {
      failed = true;
      console.error(`Could not delete from ${table}: ${err.message}`);
    }
  }
  if (failed) process.exitCode = 1;
}

main().catch((err) => {
  console.error(err.message ?? err);
  process.exit(1);
});
