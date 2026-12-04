import { randomBytes } from "node:crypto";
import { getSupabaseAdmin } from "@/lib/supabase-admin";

/*
 * Safety harness for the database scope tests. They run against the
 * production Supabase project (there is no separate test database), so:
 *
 * 1. Every row is clearly fake: team names start with "zz-test-", emails
 *    start with "zz-test-" and end in "@example.test", and client and message
 *    business names start with "ZZ TEST" (stage 2 on).
 * 2. Before seeding, nothing it is about to create may already exist.
 * 3. It records the id of every row it creates, including rows the code
 *    under test creates inside its teams, and teardown deletes ONLY those ids,
 *    child tables first, each table in its own try/finally so one failure
 *    doesn't stop the rest. Each recorded team and member is re-checked
 *    against the fake patterns before it is deleted.
 * 4. It only touches dioshift-web tables, never a SaaS (Prisma) table and
 *    never admin_users. No truncate, no delete by pattern. Stage 2 adds the
 *    client tables: streaming_signups and its children (signup_payments,
 *    signup_assignments, signup_activity, signup_notes) and contact_messages.
 *
 * A crashed run can leave rows behind: npm run test:db:cleanup lists and
 * removes them (scripts/test-db-cleanup.mjs).
 */

export const TEAM_PREFIX = "zz-test-";
export const EMAIL_PREFIX = "zz-test-";
export const EMAIL_DOMAIN = "@example.test";
export const BUSINESS_PREFIX = "ZZ TEST";

export function assertDbTestsAllowed(): void {
  if (process.env.ALLOW_DB_TESTS !== "true") throw new Error("ALLOW_DB_TESTS is not set. Refusing to touch the database.");
  if (process.env.RESEND_API_KEY) throw new Error("RESEND_API_KEY is set in the test process. Refusing to run (tests never send email).");
  if (process.env.STRIPE_SECRET_KEY) throw new Error("STRIPE_SECRET_KEY is set in the test process. Refusing to run.");
}

export const isFakeTeamName = (name: string) => name.startsWith(TEAM_PREFIX);
export const isFakeEmail = (email: string) => email.startsWith(EMAIL_PREFIX) && email.endsWith(EMAIL_DOMAIN);
export const isFakeBusiness = (name: string) => name.startsWith(BUSINESS_PREFIX);

/** Tables the harness may delete from, in a safe order (children first). */
const TABLE_ORDER = [
  "signup_payments",
  "signup_activity",
  "signup_notes",
  "signup_assignments",
  "streaming_signups",
  "contact_messages",
  "reseller_activity",
  "reseller_rate_changes",
  "reseller_slug_history",
  "reseller_members",
  "reseller_teams",
] as const;
/** Children of a signup, found by signup_id. */
const SIGNUP_CHILDREN = ["signup_payments", "signup_activity", "signup_notes", "signup_assignments"] as const;
type Table = (typeof TABLE_ORDER)[number];

const CHUNK = 100;
function chunks<T>(items: T[]): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += CHUNK) out.push(items.slice(i, i + CHUNK));
  return out;
}

export class DbTestHarness {
  /** Short random id in every fake name, so runs never collide. */
  readonly run = randomBytes(3).toString("hex");
  private readonly recorded: Record<Table, Set<string>> = {
    signup_payments: new Set(),
    signup_activity: new Set(),
    signup_notes: new Set(),
    signup_assignments: new Set(),
    streaming_signups: new Set(),
    contact_messages: new Set(),
    reseller_activity: new Set(),
    reseller_rate_changes: new Set(),
    reseller_slug_history: new Set(), // keyed by slug
    reseller_members: new Set(),
    reseller_teams: new Set(),
  };
  readonly skipped: string[] = [];

  constructor() {
    assertDbTestsAllowed();
  }

  email(label: string): string {
    return `${EMAIL_PREFIX}${this.run}-${label}${EMAIL_DOMAIN}`;
  }

  teamName(label: string): string {
    return `${TEAM_PREFIX}${this.run}-${label}`;
  }

  /** "ZZ Test 1a2b3c A Rep1": its generated slug is "zz-test-1a2b3c-a-rep1". */
  personName(label: string): string {
    return `ZZ Test ${this.run} ${label}`;
  }

  slugFor(label: string): string {
    return `zz-test-${this.run}-${label.toLowerCase().replace(/[^a-z0-9]+/g, "-")}`;
  }

  recordTeam(id: string): void {
    this.recorded.reseller_teams.add(id);
  }

  recordMember(id: string): void {
    this.recorded.reseller_members.add(id);
  }

  /** "ZZ TEST 1a2b3c A1": a fake client or message business name. */
  businessName(label: string): string {
    return `${BUSINESS_PREFIX} ${this.run} ${label}`;
  }

  recordSignup(id: string): void {
    this.recorded.streaming_signups.add(id);
  }

  recordContactMessage(id: string): void {
    this.recorded.contact_messages.add(id);
  }

  /** Stops the run if any email or slug it is about to use already exists. */
  async preflight({
    emails,
    slugs,
    teamNames,
    clientEmails,
  }: {
    emails: string[];
    slugs: string[];
    teamNames: string[];
    /** Emails of fake clients and messages the tests will create (stage 2 on). */
    clientEmails?: string[];
  }): Promise<void> {
    const db = getSupabaseAdmin();
    for (const e of emails) if (!isFakeEmail(e)) throw new Error(`Not a fake email: ${e}`);
    for (const n of teamNames) if (!isFakeTeamName(n)) throw new Error(`Not a fake team name: ${n}`);

    const [byEmail, bySlug, byOldSlug, byTeam] = await Promise.all([
      db.from("reseller_members").select("email").in("email", emails),
      db.from("reseller_members").select("slug").in("slug", slugs),
      db.from("reseller_slug_history").select("slug").in("slug", slugs),
      db.from("reseller_teams").select("name").in("name", teamNames),
    ]);
    for (const r of [byEmail, bySlug, byOldSlug, byTeam]) {
      if (r.error) throw new Error(`Preflight check failed (is the stage 1 SQL run?): ${r.error.message}`);
    }
    const clashes = [
      ...(byEmail.data ?? []).map((r) => r.email as string),
      ...(bySlug.data ?? []).map((r) => r.slug as string),
      ...(byOldSlug.data ?? []).map((r) => r.slug as string),
      ...(byTeam.data ?? []).map((r) => r.name as string),
    ];
    if (clientEmails?.length) {
      for (const e of clientEmails) if (!isFakeEmail(e)) throw new Error(`Not a fake email: ${e}`);
      const [signups, messages] = await Promise.all([
        db.from("streaming_signups").select("email").in("email", clientEmails),
        db.from("contact_messages").select("email").in("email", clientEmails),
      ]);
      for (const r of [signups, messages]) {
        if (r.error) throw new Error(`Preflight check failed: ${r.error.message}`);
      }
      clashes.push(...(signups.data ?? []).map((r) => r.email as string), ...(messages.data ?? []).map((r) => r.email as string));
    }
    if (clashes.length) throw new Error(`Stop: these already exist, so the tests won't seed: ${clashes.join(", ")}`);
  }

  /** Records every child row of the recorded teams and members (rows the code under test created). */
  private async collectChildren(): Promise<void> {
    const db = getSupabaseAdmin();
    const teamIds = [...this.recorded.reseller_teams];
    for (const ids of chunks(teamIds)) {
      const [members, rates, activity] = await Promise.all([
        db.from("reseller_members").select("id").in("team_id", ids),
        db.from("reseller_rate_changes").select("id").in("team_id", ids),
        db.from("reseller_activity").select("id").in("team_id", ids),
      ]);
      if (members.error || rates.error || activity.error) {
        throw new Error(`Could not list rows to clean up: ${(members.error ?? rates.error ?? activity.error)!.message}`);
      }
      for (const r of members.data ?? []) this.recorded.reseller_members.add(r.id as string);
      for (const r of rates.data ?? []) this.recorded.reseller_rate_changes.add(r.id as string);
      for (const r of activity.data ?? []) this.recorded.reseller_activity.add(r.id as string);
    }
    for (const ids of chunks([...this.recorded.reseller_members])) {
      const { data, error } = await db.from("reseller_slug_history").select("slug").in("member_id", ids);
      if (error) throw new Error(`Could not list slug history to clean up: ${error.message}`);
      for (const r of data ?? []) this.recorded.reseller_slug_history.add(r.slug as string);
    }

    // Clients and messages the code under test created in our teams (verifyFake checks each one).
    for (const ids of chunks(teamIds)) {
      const [signups, messages] = await Promise.all([
        db.from("streaming_signups").select("id").in("team_id", ids),
        db.from("contact_messages").select("id").in("team_id", ids),
      ]);
      if (signups.error || messages.error) {
        throw new Error(`Could not list clients to clean up: ${(signups.error ?? messages.error)!.message}`);
      }
      for (const r of signups.data ?? []) this.recorded.streaming_signups.add(r.id as string);
      for (const r of messages.data ?? []) this.recorded.contact_messages.add(r.id as string);
    }
    for (const ids of chunks([...this.recorded.streaming_signups])) {
      for (const table of SIGNUP_CHILDREN) {
        const { data, error } = await db.from(table).select("id").in("signup_id", ids);
        if (error) throw new Error(`Could not list ${table} to clean up: ${error.message}`);
        for (const r of data ?? []) this.recorded[table].add(r.id as string);
      }
    }
  }

  /** Drops recorded teams and members that don't match the fake patterns (and reports them). */
  private async verifyFake(): Promise<void> {
    const db = getSupabaseAdmin();
    for (const ids of chunks([...this.recorded.reseller_teams])) {
      const { data, error } = await db.from("reseller_teams").select("id, name").in("id", ids);
      if (error) throw new Error(error.message);
      for (const row of data ?? []) {
        if (!isFakeTeamName(row.name as string)) {
          this.recorded.reseller_teams.delete(row.id as string);
          this.skipped.push(`team ${row.id} (${row.name}): name doesn't start with ${TEAM_PREFIX}`);
        }
      }
    }
    for (const ids of chunks([...this.recorded.reseller_members])) {
      const { data, error } = await db.from("reseller_members").select("id, email").in("id", ids);
      if (error) throw new Error(error.message);
      for (const row of data ?? []) {
        if (!isFakeEmail(row.email as string)) {
          this.recorded.reseller_members.delete(row.id as string);
          this.skipped.push(`member ${row.id} (${row.email}): not a fake email`);
        }
      }
    }
    for (const table of ["streaming_signups", "contact_messages"] as const) {
      for (const ids of chunks([...this.recorded[table]])) {
        const { data, error } = await db.from(table).select("id, business_name, email").in("id", ids);
        if (error) throw new Error(error.message);
        for (const row of data ?? []) {
          if (!isFakeBusiness(row.business_name as string) || !isFakeEmail(row.email as string)) {
            this.recorded[table].delete(row.id as string);
            this.skipped.push(`${table} ${row.id} (${row.business_name}, ${row.email}): not fake`);
          }
        }
      }
    }
  }

  /** Deletes exactly the recorded rows. Safe to call more than once. */
  async teardown(): Promise<{ deleted: Record<Table, number>; problems: string[] }> {
    const db = getSupabaseAdmin();
    const problems: string[] = [];
    const deleted = Object.fromEntries(TABLE_ORDER.map((t) => [t, 0])) as Record<Table, number>;

    try {
      await this.collectChildren();
      await this.verifyFake();
    } catch (err) {
      problems.push(`Before deleting: ${(err as Error).message}`);
    }
    if (this.skipped.length) {
      // Something recorded isn't fake. Delete nothing; a person checks it, then runs test:db:cleanup.
      return { deleted, problems: [...problems, ...this.skipped.map((s) => `Not deleted, check by hand: ${s}`)] };
    }

    for (const table of TABLE_ORDER) {
      try {
        const keys = [...this.recorded[table]];
        const keyColumn = table === "reseller_slug_history" ? "slug" : "id";
        for (const batch of chunks(keys)) {
          const { data, error } = await db.from(table).delete().in(keyColumn, batch).select(keyColumn);
          if (error) throw new Error(error.message);
          deleted[table] += data?.length ?? 0;
          for (const key of batch) this.recorded[table].delete(key);
        }
      } catch (err) {
        problems.push(`${table}: ${(err as Error).message}`);
      }
      // Keep going with the next table either way; anything left is reported.
    }
    return { deleted, problems };
  }
}
