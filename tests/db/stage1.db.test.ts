import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { findActiveMember, isActiveMemberEmail, resolveAccount } from "@/lib/auth/accounts";
import { loadPortalSession, memberActor, type PortalSession } from "@/lib/auth/portal-session";
import { signPortalToken, signSessionToken } from "@/lib/auth/session-token";
import { countActiveMembers, getMyAccount, getTeamForRep, getTeamForTeamAdmin, getTeamMember, listTeamMembers } from "@/lib/portal/data";
import { getSupabaseAdmin } from "@/lib/supabase-admin";
import { isSlugTaken } from "@/lib/teams/data";
import {
  changeMemberEmail,
  changeMemberSlug,
  createTeam,
  deactivateTeam,
  inviteMember,
  reactivateTeam,
  renameTeam,
  setDefaultShare,
  setMemberActive,
  setMemberRole,
  setPaymentContact,
  updateMemberProfile,
} from "@/lib/teams/mutations";
import type { AdminActor } from "@/lib/teams/permissions";
import type { MemberRow, TeamRow } from "@/lib/teams/types";
import { DbTestHarness } from "./harness";

/*
 * Stage 1 database scope tests: sessions, team and member scoping, and the
 * permission rules that exist so far. Run against the production database
 * with fake rows only (see harness.ts). Tests run in order and share state.
 *
 * Seed: team A (TA a-admin1, TA a-admin2, rep a-rep1, rep a-rep2) with a
 * distinctive wholesale CPM of $15.37, and team B (TA b-admin1, rep b-rep1).
 */

const h = new DbTestHarness();
const db = () => getSupabaseAdmin();
const admin: AdminActor = { kind: "admin", email: h.email("dioshift-admin") };

const PEOPLE = {
  aAdmin1: { label: "A Admin1", team: "a", role: "team_admin" },
  aAdmin2: { label: "A Admin2", team: "a", role: "team_admin" },
  aRep1: { label: "A Rep1", team: "a", role: "rep" },
  aRep2: { label: "A Rep2", team: "a", role: "rep" },
  bAdmin1: { label: "B Admin1", team: "b", role: "team_admin" },
  bRep1: { label: "B Rep1", team: "b", role: "rep" },
} as const;
type Person = keyof typeof PEOPLE;

const emailOf = (p: Person) => h.email(PEOPLE[p].label.toLowerCase().replace(" ", "-"));
const nameOf = (p: Person) => h.personName(PEOPLE[p].label);

const EXTRA = {
  newTa: h.email("a-admin3"),
  repByRep: h.email("not-allowed-1"),
  repOnB: h.email("not-allowed-2"),
  changedEmail: h.email("a-rep1-new"),
  paymentContact: h.email("payment-contact"),
  newSlug: h.slugFor("A Rep1 New"),
};

const ids: Partial<Record<Person, string>> = {};
const teams: { a?: string; b?: string } = {};

async function member(id: string): Promise<MemberRow> {
  const { data, error } = await db().from("reseller_members").select("*").eq("id", id).single<MemberRow>();
  if (error) throw new Error(error.message);
  return data;
}

async function team(id: string): Promise<TeamRow> {
  const { data, error } = await db().from("reseller_teams").select("*").eq("id", id).single<TeamRow>();
  if (error) throw new Error(error.message);
  return data;
}

async function tokenFor(p: Person, email = emailOf(p)): Promise<string> {
  return signPortalToken({ email, mid: ids[p]! });
}

async function sessionOf(p: Person): Promise<PortalSession> {
  const s = await loadPortalSession(await tokenFor(p));
  if (!s) throw new Error(`No session for ${p}`);
  return s;
}

beforeAll(async () => {
  try {
    await h.preflight({
      emails: [...(Object.keys(PEOPLE) as Person[]).map(emailOf), ...Object.values(EXTRA).filter((v) => v.includes("@"))],
      slugs: [...(Object.keys(PEOPLE) as Person[]).map((p) => h.slugFor(PEOPLE[p].label)), h.slugFor("A Admin3"), EXTRA.newSlug],
      teamNames: [h.teamName("a"), h.teamName("b"), h.teamName("a-renamed")],
    });

    for (const t of ["a", "b"] as const) {
      const first: Person = t === "a" ? "aAdmin1" : "bAdmin1";
      const created = await createTeam(admin, {
        name: h.teamName(t),
        wholesaleCpm: t === "a" ? "15.37" : "12",
        adminName: nameOf(first),
        adminEmail: emailOf(first),
      });
      if (!created.ok) throw new Error(`Seed: could not create team ${t}: ${created.message}`);
      teams[t] = created.data.teamId;
      h.recordTeam(created.data.teamId);
    }

    for (const p of Object.keys(PEOPLE) as Person[]) {
      if (p === "aAdmin1" || p === "bAdmin1") continue;
      const invited = await inviteMember(admin, {
        teamId: teams[PEOPLE[p].team]!,
        name: nameOf(p),
        email: emailOf(p),
        role: PEOPLE[p].role,
      });
      if (!invited.ok) throw new Error(`Seed: could not add ${p}: ${invited.message}`);
      h.recordMember(invited.data.member.id);
    }

    const { data, error } = await db()
      .from("reseller_members")
      .select("id, email")
      .in("team_id", [teams.a!, teams.b!]);
    if (error) throw new Error(error.message);
    for (const p of Object.keys(PEOPLE) as Person[]) {
      const row = (data ?? []).find((r) => r.email === emailOf(p));
      if (!row) throw new Error(`Seed: ${p} is missing`);
      ids[p] = row.id as string;
      h.recordMember(row.id as string);
    }
  } catch (err) {
    // Seeding failed part way: afterAll still runs teardown for whatever was recorded.
    console.error("[db tests] Seeding failed. Cleaning up what was created.");
    throw err;
  }
});

/** Runs whether the tests passed, failed or the seed broke. Deletes only the recorded fake rows. */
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

describe("create_team", () => {
  it("dates exactly one wholesale rate at the team's created_at, and sets no default share", async () => {
    const t = await team(teams.a!);
    expect(t.wholesale_cpm_cents).toBe(1537);
    expect(t.default_rep_share_bps).toBeNull();
    const { data } = await db().from("reseller_rate_changes").select("*").eq("team_id", teams.a!);
    expect(data).toHaveLength(1);
    expect(data![0]).toMatchObject({ kind: "wholesale_cpm", value: 1537, member_id: null });
    expect(new Date(data![0].effective_at as string).getTime()).toBe(new Date(t.created_at).getTime());
  });

  it("refuses a wholesale CPM equal to retail ($25) or missing, and creates nothing", async () => {
    for (const wholesaleCpm of ["25", "30", ""]) {
      const result = await createTeam(admin, {
        name: h.teamName("refused"),
        wholesaleCpm,
        adminName: "x",
        adminEmail: h.email("refused"),
      });
      expect(result.ok).toBe(false);
    }
    const { data } = await db().from("reseller_teams").select("id").eq("name", h.teamName("refused"));
    expect(data).toHaveLength(0);
  });

  it("the first team admin is active, a team admin, with the generated slug", async () => {
    const m = await member(ids.aAdmin1!);
    expect(m).toMatchObject({ role: "team_admin", active: true, team_id: teams.a, slug: h.slugFor("A Admin1") });
  });
});

describe("sessions", () => {
  it("each member loads with their own team and role", async () => {
    for (const p of Object.keys(PEOPLE) as Person[]) {
      const s = await sessionOf(p);
      expect(s).toMatchObject({ memberId: ids[p], teamId: teams[PEOPLE[p].team], role: PEOPLE[p].role, email: emailOf(p) });
    }
  });

  it("an admin token is not a portal session", async () => {
    expect(await loadPortalSession(await signSessionToken(emailOf("aAdmin1")))).toBeNull();
  });

  it("a token whose email doesn't match the member is refused", async () => {
    expect(await loadPortalSession(await tokenFor("aRep1", emailOf("aRep2")))).toBeNull();
  });

  it("a token for a member that doesn't exist is refused", async () => {
    expect(await loadPortalSession(await signPortalToken({ email: emailOf("aRep1"), mid: "00000000-0000-4000-8000-000000000000" }))).toBeNull();
  });

  it("resolveAccount finds members, and nothing for unknown emails", async () => {
    const account = await resolveAccount(emailOf("aRep1"));
    expect(account?.kind).toBe("member");
    expect(await resolveAccount(h.email("nobody"))).toBeNull();
    expect(await isActiveMemberEmail(emailOf("aAdmin1"))).toBe(true);
  });
});

describe("scoping: portal reads", () => {
  it("a team admin lists exactly their team's members", async () => {
    const list = await listTeamMembers(await sessionOf("aAdmin1"));
    expect(list.map((m) => m.id).sort()).toEqual([ids.aAdmin1, ids.aAdmin2, ids.aRep1, ids.aRep2].sort());
  });

  it("a team admin can't open a member of another team", async () => {
    expect(await getTeamMember(await sessionOf("aAdmin1"), ids.bRep1!)).toBeNull();
    expect(await getTeamMember(await sessionOf("aAdmin1"), ids.aRep1!)).not.toBeNull();
  });

  it("a rep can't list members or open a member (404)", async () => {
    const rep = await sessionOf("aRep1");
    await expect(listTeamMembers(rep)).rejects.toThrow();
    await expect(getTeamMember(rep, ids.aRep2!)).rejects.toThrow();
    await expect(getTeamForTeamAdmin(rep)).rejects.toThrow();
  });

  it("a rep sees their team's name and nothing else about it", async () => {
    const view = await getTeamForRep(await sessionOf("aRep1"));
    expect(Object.keys(view)).toEqual(["name"]);
    const json = JSON.stringify(view);
    expect(json).not.toMatch(/1537|15\.37|wholesale|share|bps/i);
  });

  it("a rep's counts and account are only their own", async () => {
    const rep = await sessionOf("aRep1");
    expect(await countActiveMembers(rep)).toEqual({ teamAdmins: 0, reps: 1 });
    const me = await getMyAccount(rep);
    expect(me.id).toBe(ids.aRep1);
    expect(JSON.stringify(me)).not.toMatch(/1537|wholesale|share|bps/i);
  });

  it("a team admin sees the wholesale CPM of their own team", async () => {
    expect((await getTeamForTeamAdmin(await sessionOf("aAdmin1"))).wholesaleCpmCents).toBe(1537);
    expect((await getTeamForTeamAdmin(await sessionOf("bAdmin1"))).wholesaleCpmCents).toBe(1200);
  });
});

describe("permissions: a rep", () => {
  it("can't rename the team, invite, set the share, or act on another rep; nothing changes", async () => {
    const rep = memberActor(await sessionOf("aRep1"));
    const before = { team: await team(teams.a!), rep2: await member(ids.aRep2!) };

    expect((await renameTeam(rep, { teamId: teams.a!, name: h.teamName("hacked") })).ok).toBe(false);
    expect((await inviteMember(rep, { teamId: teams.a!, name: "x", email: EXTRA.repByRep, role: "rep" })).ok).toBe(false);
    expect((await setDefaultShare(rep, { teamId: teams.a!, percent: "90" })).ok).toBe(false);
    expect((await updateMemberProfile(rep, { memberId: ids.aRep2!, name: "Hacked", phone: "" })).ok).toBe(false);
    expect((await setMemberActive(rep, { memberId: ids.aRep2!, active: "false" })).ok).toBe(false);
    expect((await setMemberRole(rep, { memberId: ids.aRep1!, role: "team_admin" })).ok).toBe(false);

    expect(await team(teams.a!)).toEqual(before.team);
    expect(await member(ids.aRep2!)).toEqual(before.rep2);
    expect(await findActiveMember(EXTRA.repByRep)).toBeNull();
  });

  it("can edit their own name and phone", async () => {
    const rep = memberActor(await sessionOf("aRep1"));
    const result = await updateMemberProfile(rep, { memberId: ids.aRep1!, name: nameOf("aRep1"), phone: "614 555 0142" });
    expect(result.ok).toBe(true);
    expect((await member(ids.aRep1!)).phone).toBe("614 555 0142");
  });
});

describe("permissions: a team admin", () => {
  it("can't touch team B; nothing changes", async () => {
    const ta = memberActor(await sessionOf("aAdmin1"));
    const before = { team: await team(teams.b!), rep: await member(ids.bRep1!), admin: await member(ids.bAdmin1!) };

    expect((await renameTeam(ta, { teamId: teams.b!, name: h.teamName("hacked") })).ok).toBe(false);
    expect((await inviteMember(ta, { teamId: teams.b!, name: "x", email: EXTRA.repOnB, role: "rep" })).ok).toBe(false);
    expect((await setDefaultShare(ta, { teamId: teams.b!, percent: "90" })).ok).toBe(false);
    expect((await updateMemberProfile(ta, { memberId: ids.bRep1!, name: "Hacked", phone: "" })).ok).toBe(false);
    expect((await setMemberActive(ta, { memberId: ids.bRep1!, active: "false" })).ok).toBe(false);
    expect((await setMemberActive(ta, { memberId: ids.bAdmin1!, active: "false" })).ok).toBe(false);

    expect(await team(teams.b!)).toEqual(before.team);
    expect(await member(ids.bRep1!)).toEqual(before.rep);
    expect(await member(ids.bAdmin1!)).toEqual(before.admin);
    expect(await findActiveMember(EXTRA.repOnB)).toBeNull();
  });

  it("can't deactivate, demote, edit or change the email of another team admin; nothing changes", async () => {
    const ta = memberActor(await sessionOf("aAdmin1"));
    const before = await member(ids.aAdmin2!);

    expect((await setMemberActive(ta, { memberId: ids.aAdmin2!, active: "false" })).ok).toBe(false);
    expect((await setMemberRole(ta, { memberId: ids.aAdmin2!, role: "rep" })).ok).toBe(false);
    expect((await updateMemberProfile(ta, { memberId: ids.aAdmin2!, name: "Hacked", phone: "" })).ok).toBe(false);
    expect((await changeMemberEmail(ta, { memberId: ids.aAdmin2!, email: h.email("hacked") })).ok).toBe(false);
    expect((await changeMemberSlug(ta, { memberId: ids.aAdmin2!, slug: h.slugFor("hacked") })).ok).toBe(false);
    expect((await setMemberRole(ta, { memberId: ids.aRep1!, role: "team_admin" })).ok).toBe(false);

    expect(await member(ids.aAdmin2!)).toEqual(before);
    expect((await member(ids.aRep1!)).role).toBe("rep");
  });

  it("can invite another team admin", async () => {
    const ta = memberActor(await sessionOf("aAdmin1"));
    const result = await inviteMember(ta, { teamId: teams.a!, name: h.personName("A Admin3"), email: EXTRA.newTa, role: "team_admin" });
    expect(result.ok).toBe(true);
    if (result.ok) h.recordMember(result.data.member.id);
    expect((await findActiveMember(EXTRA.newTa))?.member.role).toBe("team_admin");
  });

  it("can rename their team", async () => {
    const ta = memberActor(await sessionOf("aAdmin1"));
    expect((await renameTeam(ta, { teamId: teams.a!, name: h.teamName("a-renamed") })).ok).toBe(true);
    expect((await sessionOf("aRep1")).teamName).toBe(h.teamName("a-renamed"));
  });

  it("can set the default share, which writes a dated rate change and clears the banner", async () => {
    const ta = memberActor(await sessionOf("aAdmin1"));
    expect((await sessionOf("aAdmin1")).teamHasDefaultShare).toBe(false);
    expect((await setDefaultShare(ta, { teamId: teams.a!, percent: "50" })).ok).toBe(true);
    expect((await team(teams.a!)).default_rep_share_bps).toBe(5000);
    const { data } = await db().from("reseller_rate_changes").select("*").eq("team_id", teams.a!).eq("kind", "rep_share");
    expect(data).toHaveLength(1);
    expect(data![0]).toMatchObject({ value: 5000, member_id: null, changed_by: emailOf("aAdmin1") });
    expect((await sessionOf("aAdmin1")).teamHasDefaultShare).toBe(true);
  });

  it("can deactivate a rep, whose next request has no session", async () => {
    const ta = memberActor(await sessionOf("aAdmin1"));
    const repToken = await tokenFor("aRep2");
    expect(await loadPortalSession(repToken)).not.toBeNull();
    expect((await setMemberActive(ta, { memberId: ids.aRep2!, active: "false" })).ok).toBe(true);
    expect(await loadPortalSession(repToken)).toBeNull();
    expect(await resolveAccount(emailOf("aRep2"))).toBeNull();
  });
});

describe("Dioshift admin actions", () => {
  it("an admin's email can't be added as a member", async () => {
    const owner = process.env.ADMIN_BOOTSTRAP_EMAIL!;
    expect(owner).toMatch(/@example\.test$/);
    expect((await inviteMember(admin, { teamId: teams.a!, name: "x", email: owner, role: "rep" })).ok).toBe(false);
    expect(await findActiveMember(owner)).toBeNull();
  });

  it("an email already on a team can't be added again", async () => {
    expect((await inviteMember(admin, { teamId: teams.b!, name: "x", email: emailOf("aRep1"), role: "rep" })).ok).toBe(false);
  });

  it("can demote a team admin, which takes effect on their next request, and promote them back", async () => {
    expect((await setMemberRole(admin, { memberId: ids.aAdmin2!, role: "rep" })).ok).toBe(true);
    expect((await sessionOf("aAdmin2")).role).toBe("rep");
    expect((await setMemberRole(admin, { memberId: ids.aAdmin2!, role: "team_admin" })).ok).toBe(true);
    expect((await sessionOf("aAdmin2")).role).toBe("team_admin");
  });

  it("can change a slug; the old one stays taken", async () => {
    const old = (await member(ids.aRep1!)).slug;
    expect((await changeMemberSlug(admin, { memberId: ids.aRep1!, slug: EXTRA.newSlug })).ok).toBe(true);
    expect((await member(ids.aRep1!)).slug).toBe(EXTRA.newSlug);
    expect(await isSlugTaken(old)).toBe(true);
  });

  it("can change an email; the old session ends", async () => {
    const oldToken = await tokenFor("aRep1");
    expect((await changeMemberEmail(admin, { memberId: ids.aRep1!, email: EXTRA.changedEmail })).ok).toBe(true);
    expect(await loadPortalSession(oldToken)).toBeNull();
    expect(await loadPortalSession(await signPortalToken({ email: EXTRA.changedEmail, mid: ids.aRep1! }))).not.toBeNull();
  });

  it("can set and clear the payment contact", async () => {
    expect((await setPaymentContact(admin, { teamId: teams.a!, email: EXTRA.paymentContact })).ok).toBe(true);
    expect((await team(teams.a!)).payment_contact_email).toBe(EXTRA.paymentContact);
    expect((await setPaymentContact(admin, { teamId: teams.a!, email: "" })).ok).toBe(true);
    expect((await team(teams.a!)).payment_contact_email).toBeNull();
  });

  it("a team admin can't set the payment contact", async () => {
    const ta = memberActor(await sessionOf("aAdmin1"));
    expect((await setPaymentContact(ta, { teamId: teams.a!, email: EXTRA.paymentContact })).ok).toBe(false);
    expect((await team(teams.a!)).payment_contact_email).toBeNull();
  });

  it("deactivating a team ends every member's session; reactivating brings back only those it turned off", async () => {
    // Rep B1 is turned off on their own first, so they must stay off.
    expect((await setMemberActive(admin, { memberId: ids.bRep1!, active: "false" })).ok).toBe(true);
    const adminToken = await tokenFor("bAdmin1");

    const off = await deactivateTeam(admin, { teamId: teams.b!, moveTo: "house" });
    expect(off.ok).toBe(true);
    if (off.ok) {
      expect(off.data.clientsMoved).toBe(0);
      expect(off.data.teamAdminEmails).toEqual([emailOf("bAdmin1")]);
    }
    expect(await loadPortalSession(adminToken)).toBeNull();
    expect((await deactivateTeam(admin, { teamId: teams.b!, moveTo: "house" })).ok).toBe(false);

    expect((await reactivateTeam(admin, { teamId: teams.b! })).ok).toBe(true);
    expect(await loadPortalSession(adminToken)).not.toBeNull();
    expect((await member(ids.bRep1!)).active).toBe(false);
  });

  it("a team admin can't deactivate a team", async () => {
    const ta = memberActor(await sessionOf("aAdmin1"));
    expect((await deactivateTeam(ta, { teamId: teams.a!, moveTo: "house" })).ok).toBe(false);
    expect((await team(teams.a!)).active).toBe(true);
  });
});
