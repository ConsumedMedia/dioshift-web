import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { findMemberIdBySlug, readAttribution, signRefToken, type Attribution } from "@/lib/attribution";
import { saveContactMessage } from "@/lib/contact-save";
import { ownerAt, recordPayment, type PaidInvoice, type PaymentRefs } from "@/lib/payments";
import { signupSchema } from "@/lib/signup-schema";
import { buildSignupInsert } from "@/lib/signup-row";
import type { SignupRow } from "@/lib/signups";
import { getSupabaseAdmin } from "@/lib/supabase-admin";
import { changeMemberSlug, createTeam, deactivateTeam, inviteMember, setMemberActive } from "@/lib/teams/mutations";
import type { AdminActor } from "@/lib/teams/permissions";
import { DbTestHarness } from "./harness";

/*
 * Stage 2 database tests: rep link attribution on signups and messages, the
 * first ownership record, payment records (owner at paid_at, idempotent,
 * excluding tax, mode guard), and deactivate_team moving clients. Run against
 * the production database with fake rows only (see harness.ts). Tests run in
 * order and share state. Never sends email (the code below the routes is
 * called directly) and never calls Stripe (a local stand-in gives the payment
 * ids).
 *
 * Seed: team A (TA a-admin1, reps a-rep1 and a-rep2), team B (TA b-admin1),
 * team C (TA c-admin1, where team A's clients move at the end).
 */

const h = new DbTestHarness();
const db = () => getSupabaseAdmin();
const admin: AdminActor = { kind: "admin", email: h.email("dioshift-admin") };

const PEOPLE = {
  aAdmin1: { label: "A Admin1", team: "a", role: "team_admin" },
  aRep1: { label: "A Rep1", team: "a", role: "rep" },
  aRep2: { label: "A Rep2", team: "a", role: "rep" },
  bAdmin1: { label: "B Admin1", team: "b", role: "team_admin" },
  cAdmin1: { label: "C Admin1", team: "c", role: "team_admin" },
} as const;
type Person = keyof typeof PEOPLE;
type TeamKey = "a" | "b" | "c";
const FIRST_ADMIN: Record<TeamKey, Person> = { a: "aAdmin1", b: "bAdmin1", c: "cAdmin1" };

const emailOf = (p: Person) => h.email(PEOPLE[p].label.toLowerCase().replace(" ", "-"));
const nameOf = (p: Person) => h.personName(PEOPLE[p].label);
const clientEmail = (label: string) => h.email(`client-${label}`);
const CLIENTS = ["a1", "house", "inactive", "b1", "b2", "msg"] as const;
const NEW_SLUG = h.slugFor("A Rep2 New");

const ids = {} as Record<Person, string>;
const teams = {} as Record<TeamKey, string>;
const signups: Record<string, string> = {};
const SUBSCRIPTION = `sub_zztest_${h.run}`;

function form(label: string) {
  return signupSchema.parse({
    packageId: "150k",
    businessName: h.businessName(label),
    contactName: "ZZ Test Contact",
    email: clientEmail(label),
    phone: "614 555 0100",
    website: "",
    businessCategory: "Home Services",
    businessCategoryOther: "",
    businessCity: "Columbus",
    businessState: "OH",
    businessZip: "43215",
    serviceAreaType: "radius",
    serviceAreaDetails: "",
    radiusMiles: "15",
    targetAgeRanges: ["25-34"],
    targetGender: "all",
    targetHouseholdIncome: "",
    targetInterests: "",
    preferredStart: "asap",
    creativeStatus: "need",
    creativeLink: "",
    creativeSpecsConfirmed: false,
    creativeNotes: "",
    additionalNotes: "",
    termsAccepted: true,
    termsName: "ZZ Test Contact",
  });
}

/** Signs up a fake client exactly as POST /api/signup does, minus Stripe and email. */
async function signUp(label: string, attribution: Attribution | null): Promise<SignupRow> {
  const insert = buildSignupInsert({
    data: form(label),
    attribution,
    terms: { name: "ZZ Test Contact", ip: "203.0.113.9", userAgent: "zz-test-agent" },
  });
  const { data, error } = await db().from("streaming_signups").insert(insert).select("*").single<SignupRow>();
  if (error) throw new Error(`Could not insert signup ${label}: ${error.message}`);
  h.recordSignup(data.id);
  signups[label] = data.id;
  return data;
}

async function linkFor(p: Person): Promise<Attribution | null> {
  return readAttribution(await signRefToken({ mid: ids[p], src: "link" }));
}

async function signup(id: string): Promise<SignupRow> {
  const { data, error } = await db().from("streaming_signups").select("*").eq("id", id).single<SignupRow>();
  if (error) throw new Error(error.message);
  return data;
}

async function assignments(signupId: string) {
  const { data, error } = await db()
    .from("signup_assignments")
    .select("*")
    .eq("signup_id", signupId)
    .order("started_at", { ascending: true });
  if (error) throw new Error(error.message);
  return data as { id: string; team_id: string | null; rep_id: string | null; started_at: string; ended_at: string | null; assigned_by: string; reason: string }[];
}

async function payments(signupId: string) {
  const { data, error } = await db().from("signup_payments").select("*").eq("signup_id", signupId).order("paid_at");
  if (error) throw new Error(error.message);
  return data as Record<string, unknown>[];
}

function invoice(n: number, signupId: string, paidAt: Date, over: Partial<PaidInvoice> = {}): PaidInvoice {
  return {
    id: `in_zztest_${h.run}_${n}`,
    livemode: false,
    amount_paid: 395_000,
    billing_reason: "subscription_cycle",
    total_taxes: [{ amount: 20_000 }] as PaidInvoice["total_taxes"],
    status_transitions: { paid_at: Math.floor(paidAt.getTime() / 1000) } as PaidInvoice["status_transitions"],
    parent: {
      subscription_details: { subscription: SUBSCRIPTION, metadata: { source: "streaming_signup", signup_id: signupId } },
    } as unknown as PaidInvoice["parent"],
    payments: undefined,
    ...over,
  };
}

/** Local stand-in for the Stripe read: counts calls, never touches Stripe. */
let refCalls = 0;
const fetchRefs = async (): Promise<PaymentRefs> => {
  refCalls++;
  return { paymentIntentId: `pi_zztest_${h.run}`, chargeId: `ch_zztest_${h.run}` };
};

beforeAll(async () => {
  try {
    const check = await db().from("signup_assignments").select("id").limit(1);
    if (check.error) throw new Error(`Run supabase/2026-12-04_teams_2_attribution.sql first: ${check.error.message}`);

    await h.preflight({
      emails: (Object.keys(PEOPLE) as Person[]).map(emailOf),
      slugs: [...(Object.keys(PEOPLE) as Person[]).map((p) => h.slugFor(PEOPLE[p].label)), NEW_SLUG],
      teamNames: [h.teamName("a"), h.teamName("b"), h.teamName("c")],
      clientEmails: CLIENTS.map(clientEmail),
    });

    for (const t of ["a", "b", "c"] as const) {
      const first = FIRST_ADMIN[t];
      const created = await createTeam(admin, { name: h.teamName(t), wholesaleCpm: "15", adminName: nameOf(first), adminEmail: emailOf(first) });
      if (!created.ok) throw new Error(`Seed: could not create team ${t}: ${created.message}`);
      teams[t] = created.data.teamId;
      h.recordTeam(created.data.teamId);
    }
    for (const p of ["aRep1", "aRep2"] as const) {
      const invited = await inviteMember(admin, { teamId: teams.a, name: nameOf(p), email: emailOf(p), role: "rep" });
      if (!invited.ok) throw new Error(`Seed: could not add ${p}: ${invited.message}`);
      h.recordMember(invited.data.member.id);
    }
    const { data, error } = await db().from("reseller_members").select("id, email").in("team_id", Object.values(teams));
    if (error) throw new Error(error.message);
    for (const p of Object.keys(PEOPLE) as Person[]) {
      const row = (data ?? []).find((r) => r.email === emailOf(p));
      if (!row) throw new Error(`Seed: ${p} is missing`);
      ids[p] = row.id as string;
      h.recordMember(row.id as string);
    }
  } catch (err) {
    console.error("[db tests] Seeding failed. Cleaning up what was created.");
    throw err;
  }
});

afterAll(async () => {
  let problems: string[] = [];
  try {
    const result = await h.teardown();
    problems = result.problems;
    console.log("[db tests] Deleted:", result.deleted);
  } finally {
    if (problems.length) console.error("[db tests] Cleanup problems. Run npm run test:db:cleanup to see what's left:", problems);
  }
});

// ---------------------------------------------------------------------------

describe("signups through a rep link", () => {
  it("the slug finds the rep, and the cookie resolves to them", async () => {
    expect(await findMemberIdBySlug(h.slugFor("A Rep1"))).toBe(ids.aRep1);
    expect(await findMemberIdBySlug(h.slugFor("A Rep1").toUpperCase())).toBe(ids.aRep1);
    expect(await findMemberIdBySlug(h.slugFor("nobody"))).toBeNull();
    const a = await linkFor("aRep1");
    expect(a).toMatchObject({ inactive: false, member: { id: ids.aRep1 }, team: { id: teams.a } });
  });

  it("get the team, the rep, the Terms record and the first assignment", async () => {
    const row = await signUp("a1", await linkFor("aRep1"));
    expect(row).toMatchObject({
      team_id: teams.a,
      rep_id: ids.aRep1,
      attribution_source: "rep_link",
      attributed_member_id: ids.aRep1,
      terms_accepted_via: "client_self",
      terms_accepted_name: "ZZ Test Contact",
      terms_accepted_ip: "203.0.113.9",
      terms_accepted_user_agent: "zz-test-agent",
      cpm_cents: 2500,
      monthly_price_cents: 375_000,
    });
    const rows = await assignments(row.id);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ team_id: teams.a, rep_id: ids.aRep1, ended_at: null, assigned_by: "system", reason: "signup" });
    expect(new Date(rows[0].started_at).getTime()).toBe(new Date(row.created_at).getTime());
  });
});

describe("House signups", () => {
  it("no link, or a tampered one: no team, no rep, no assignment", async () => {
    const token = await signRefToken({ mid: ids.aRep1, src: "link" });
    expect(await readAttribution(`${token.slice(0, -3)}abc`)).toBeNull();
    expect(await readAttribution(undefined)).toBeNull();

    const row = await signUp("house", null);
    expect(row).toMatchObject({ team_id: null, rep_id: null, attribution_source: "house", attributed_member_id: null });
    expect(await assignments(row.id)).toHaveLength(0);
  });
});

describe("retired slugs and inactive reps", () => {
  it("a corrected slug's old link still finds the rep", async () => {
    const old = h.slugFor("A Rep2");
    expect((await changeMemberSlug(admin, { memberId: ids.aRep2, slug: NEW_SLUG })).ok).toBe(true);
    expect(await findMemberIdBySlug(old)).toBe(ids.aRep2);
    expect(await findMemberIdBySlug(NEW_SLUG)).toBe(ids.aRep2);
  });

  it("an inactive rep's link credits the team with no rep", async () => {
    expect((await setMemberActive(admin, { memberId: ids.aRep2, active: "false" })).ok).toBe(true);
    const a = await linkFor("aRep2");
    expect(a).toMatchObject({ inactive: true, member: { id: ids.aRep2 }, team: { id: teams.a } });

    const row = await signUp("inactive", a);
    expect(row).toMatchObject({ team_id: teams.a, rep_id: null, attribution_source: "inactive_rep_link", attributed_member_id: ids.aRep2 });
    const rows = await assignments(row.id);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ team_id: teams.a, rep_id: null, reason: "signup" });
  });
});

describe("contact messages", () => {
  it("a message after a rep link is saved with the team and rep", async () => {
    const id = await saveContactMessage(
      { name: "ZZ Test Visitor", businessName: h.businessName("msg"), email: clientEmail("msg"), phone: "", message: "zz test" },
      await linkFor("aRep1"),
    );
    expect(id).not.toBeNull();
    h.recordContactMessage(id!);
    const { data } = await db().from("contact_messages").select("team_id, rep_id").eq("id", id!).single();
    expect(data).toEqual({ team_id: teams.a, rep_id: ids.aRep1 });
  });
});

describe("recordPayment", () => {
  // All in the past: rep A1 owned the client from `start`, team admin A1 from `movedAt`.
  const minutes = (n: number) => n * 60 * 1000;
  let start: Date;
  let movedAt: Date;

  it("snapshots the owner at paid_at, not the owner now", async () => {
    const row = await signup(signups.a1);
    start = new Date(new Date(row.created_at).getTime() - minutes(60));
    movedAt = new Date(start.getTime() + minutes(30));

    // Stand-in for a stage 3 reassignment, backdated so every moment is in the past.
    const open = (await assignments(row.id))[0];
    const closed = await db()
      .from("signup_assignments")
      .update({ started_at: start.toISOString(), ended_at: movedAt.toISOString() })
      .eq("id", open.id);
    expect(closed.error).toBeNull();
    const opened = await db().from("signup_assignments").insert({
      signup_id: row.id,
      team_id: teams.a,
      rep_id: ids.aAdmin1,
      started_at: movedAt.toISOString(),
      assigned_by: admin.email,
      reason: "reassigned",
    });
    expect(opened.error).toBeNull();
    expect((await db().from("streaming_signups").update({ rep_id: ids.aAdmin1 }).eq("id", row.id)).error).toBeNull();

    const before = await recordPayment(invoice(1, row.id, new Date(start.getTime() + minutes(15))), { keyMode: "test", fetchRefs });
    const after = await recordPayment(invoice(2, row.id, new Date(start.getTime() + minutes(45))), { keyMode: "test", fetchRefs });
    expect(before.recorded && before.payment).toMatchObject({ team_id: teams.a, rep_id: ids.aRep1 });
    expect(after.recorded && after.payment).toMatchObject({ team_id: teams.a, rep_id: ids.aAdmin1 });
  });

  it("excludes tax and keeps the client's own retail CPM", async () => {
    const [first] = await payments(signups.a1);
    expect(first).toMatchObject({
      stripe_invoice_id: `in_zztest_${h.run}_1`,
      stripe_subscription_id: SUBSCRIPTION,
      stripe_payment_intent_id: `pi_zztest_${h.run}`,
      stripe_charge_id: `ch_zztest_${h.run}`,
      billing_reason: "subscription_cycle",
      amount_paid_cents: 395_000,
      tax_cents: 20_000,
      base_cents: 375_000,
      retail_cpm_cents: 2500,
      refunded_cents: 0,
      dispute_status: null,
    });
    expect(String(first.period_month)).toMatch(/^\d{4}-\d{2}-01$/);
  });

  it("is idempotent: replaying an invoice writes nothing and reads nothing from Stripe", async () => {
    const callsBefore = refCalls;
    const replay = await recordPayment(invoice(1, signups.a1, new Date(start.getTime() + minutes(15))), { keyMode: "test", fetchRefs });
    expect(replay).toEqual({ recorded: false, reason: "duplicate" });
    expect(refCalls).toBe(callsBefore);
    expect(await payments(signups.a1)).toHaveLength(2);
  });

  it("logs payment_received once per renewal", async () => {
    const { data } = await db().from("signup_activity").select("action, details").eq("signup_id", signups.a1).eq("action", "payment_received");
    expect(data).toHaveLength(2);
  });

  it("ignores an invoice whose mode doesn't match the key", async () => {
    const live = await recordPayment(invoice(3, signups.a1, new Date(), { livemode: true }), { keyMode: "test", fetchRefs });
    expect(live).toEqual({ recorded: false, reason: "mode_mismatch" });
    const test = await recordPayment(invoice(4, signups.a1, new Date(), { livemode: false }), { keyMode: "live", fetchRefs });
    expect(test).toEqual({ recorded: false, reason: "mode_mismatch" });
    expect(await payments(signups.a1)).toHaveLength(2);
  });

  it("ignores invoices that aren't ours or paid nothing", async () => {
    const theirs = invoice(5, signups.a1, new Date(), {
      parent: { subscription_details: { subscription: SUBSCRIPTION, metadata: { source: "saas" } } } as unknown as PaidInvoice["parent"],
    });
    expect(await recordPayment(theirs, { keyMode: "test", fetchRefs })).toEqual({ recorded: false, reason: "not_ours" });
    expect(await recordPayment(invoice(6, signups.a1, new Date(), { amount_paid: 0 }), { keyMode: "test", fetchRefs })).toEqual({
      recorded: false,
      reason: "nothing_paid",
    });
    expect(await payments(signups.a1)).toHaveLength(2);
  });

  it("House clients get a payment record with no team", async () => {
    const result = await recordPayment(invoice(7, signups.house, new Date(), { billing_reason: "subscription_create" }), {
      keyMode: "test",
      fetchRefs,
    });
    expect(result.recorded && result.payment).toMatchObject({ team_id: null, rep_id: null, base_cents: 375_000 });
    // The first payment is logged by checkout.session.completed, not here.
    const { data } = await db().from("signup_activity").select("id").eq("signup_id", signups.house).eq("action", "payment_received");
    expect(data).toHaveLength(0);
  });
});

describe("deactivate_team moves the team's clients", () => {
  it("to House by default: owner columns cleared, ownership closed", async () => {
    await signUp("b1", await linkFor("bAdmin1"));
    await signUp("b2", await linkFor("bAdmin1"));

    const off = await deactivateTeam(admin, { teamId: teams.b, moveTo: "house" });
    expect(off.ok).toBe(true);
    if (off.ok) expect(off.data.clientsMoved).toBe(2);

    for (const label of ["b1", "b2"]) {
      expect(await signup(signups[label])).toMatchObject({ team_id: null, rep_id: null, attribution_source: "rep_link" });
      const rows = await assignments(signups[label]);
      expect(rows).toHaveLength(1);
      expect(rows[0].ended_at).not.toBeNull();
      expect(await ownerAt(signups[label], new Date(Date.now() + 60_000))).toEqual({ team_id: null, rep_id: null });
    }
    // The team's links now mean House.
    expect(await linkFor("bAdmin1")).toBeNull();
  });

  it("refuses to move clients to a team that's off", async () => {
    const refused = await deactivateTeam(admin, { teamId: teams.c, moveTo: teams.b });
    expect(refused.ok).toBe(false);
    const { data } = await db().from("reseller_teams").select("active").eq("id", teams.c).single();
    expect(data?.active).toBe(true);
  });

  it("to another active team when chosen: the new team, no rep, a new open assignment", async () => {
    const off = await deactivateTeam(admin, { teamId: teams.a, moveTo: teams.c });
    expect(off.ok).toBe(true);
    if (off.ok) expect(off.data.clientsMoved).toBe(2); // a1 and the inactive rep's client

    for (const label of ["a1", "inactive"]) {
      expect(await signup(signups[label])).toMatchObject({ team_id: teams.c, rep_id: null });
      const rows = await assignments(signups[label]);
      const open = rows.filter((r) => r.ended_at === null);
      expect(open).toHaveLength(1);
      expect(open[0]).toMatchObject({ team_id: teams.c, rep_id: null, reason: "team_deactivated", assigned_by: admin.email });
    }

    // A payment after the move is credited to the new team; earlier ones keep their owner.
    const later = await recordPayment(invoice(8, signups.a1, new Date(Date.now() + 60_000)), { keyMode: "test", fetchRefs });
    expect(later.recorded && later.payment).toMatchObject({ team_id: teams.c, rep_id: null });
    const all = await payments(signups.a1);
    expect(all.map((p) => p.team_id)).toEqual([teams.a, teams.a, teams.c]);
  });
});
