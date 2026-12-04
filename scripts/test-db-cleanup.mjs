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
//   children of a qualifying team.
// Rows are deleted by id, children first. Never truncates, never deletes by
// pattern alone, and only touches these dioshift-web tables:
// reseller_activity, reseller_rate_changes, reseller_slug_history,
// reseller_members, reseller_teams. Stage 3 adds the client tables.
//
// See docs/plans/teams-and-reps.md, section 9.6.

import { existsSync, readFileSync } from "node:fs";
import { parseEnv } from "node:util";
import { createClient } from "@supabase/supabase-js";

const TEAM_PREFIX = "zz-test-";
const isFakeEmail = (email) => typeof email === "string" && email.startsWith("zz-test-") && email.endsWith("@example.test");
const isFakeTeamName = (name) => typeof name === "string" && name.startsWith(TEAM_PREFIX);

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

async function select(table, columns, column, values) {
  const rows = [];
  for (const batch of chunks(values)) {
    const { data, error } = await db.from(table).select(columns).in(column, batch);
    if (error) throw new Error(`${table}: ${error.message}`);
    rows.push(...(data ?? []));
  }
  return rows;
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

  const qualifying = [];
  for (const team of teams) {
    const its = members.filter((m) => m.team_id === team.id);
    const real = its.filter((m) => !isFakeEmail(m.email));
    if (real.length) {
      console.log(`Leaving alone: team "${team.name}" has members that aren't fake: ${real.map((m) => m.email).join(", ")}`);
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

  const plan = [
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
