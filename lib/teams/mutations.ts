import "server-only";
import { z } from "zod";
import { isAllowedAdmin, normalizeEmail } from "@/lib/admin/auth";
import { getSupabaseAdmin } from "@/lib/supabase-admin";
import { getMember, getTeam, isMemberEmailTaken, isSlugTaken } from "@/lib/teams/data";
import { can, type Actor, type TeamAction } from "@/lib/teams/permissions";
import { formatBps, parseDollarsToCents, parsePercentToBps, wholesaleCpmProblem } from "@/lib/teams/rates";
import { generateSlug, isValidSlug } from "@/lib/teams/slug";
import { MEMBER_NAME_MAX, PHONE_MAX, TEAM_NAME_MAX, type MemberRole, type MemberRow, type TeamRow } from "@/lib/teams/types";

/*
 * Every write to teams, members and rates. Dioshift admin actions
 * (app/admin/_actions/teams.ts) and portal actions (app/portal/_actions/*)
 * are thin wrappers: they resolve the actor from the session, call one of
 * these, then send any email. The database scope tests call these directly.
 *
 * Every function:
 * - validates its input with zod (input comes from forms, never trusted),
 * - loads the target from the database, scoped to the actor's team when the
 *   actor is a member, so an out-of-scope id looks the same as a missing one,
 * - checks can() (lib/teams/permissions.ts) against the loaded target,
 * - updates conditionally, so a double submit changes and logs once.
 */

export type MutationResult<T = undefined> = { ok: true; message: string; data: T } | { ok: false; message: string };

const done = <T>(message: string, data: T): MutationResult<T> => ({ ok: true, message, data });
const fail = (message: string): { ok: false; message: string } => ({ ok: false, message });

const SOMETHING_WRONG = "Something went wrong. Nothing was changed. Please try again.";
const NOT_ALLOWED = "You don't have permission to do that.";
const MEMBER_NOT_FOUND = "That person wasn't found. Refresh the page.";
const TEAM_NOT_FOUND = "That team wasn't found. Refresh the page.";

// ---------------------------------------------------------------------------
// Input rules
// ---------------------------------------------------------------------------

const uuid = z.uuid("That wasn't found. Refresh the page.");

const teamName = z
  .string()
  .trim()
  .min(1, "Enter a team name.")
  .max(TEAM_NAME_MAX, `Keep the team name to ${TEAM_NAME_MAX} characters or fewer.`);

const personName = z
  .string()
  .trim()
  .min(1, "Enter a name.")
  .max(MEMBER_NAME_MAX, `Keep the name to ${MEMBER_NAME_MAX} characters or fewer.`);

const email = z
  .string()
  .trim()
  .min(1, "Enter an email address.")
  .max(254)
  .pipe(z.email("Enter a valid email address."))
  .transform(normalizeEmail);

const phone = z
  .string()
  .trim()
  .max(PHONE_MAX, `Keep the phone number to ${PHONE_MAX} characters or fewer.`)
  .refine((v) => v === "" || /^[0-9+().\-\s]{7,}$/.test(v), "Enter a valid phone number, or leave it blank.")
  .transform((v) => (v === "" ? null : v));

const role = z.enum(["team_admin", "rep"], { error: "Pick a role." });

function firstIssue(error: z.ZodError): string {
  return error.issues[0]?.message ?? "Check the form and try again.";
}

function actorEmail(actor: Actor): string {
  return actor.email;
}

/** Postgres unique violation, from a direct write or raised by one of our functions. */
function isUniqueViolation(error: { code?: string } | null): boolean {
  return error?.code === "23505";
}

async function logTeamActivity(
  teamId: string,
  memberId: string | null,
  actor: Actor,
  action: string,
  details: Record<string, unknown> | null = null,
): Promise<void> {
  const { error } = await getSupabaseAdmin()
    .from("reseller_activity")
    .insert({ team_id: teamId, member_id: memberId, actor: actorEmail(actor), action, details });
  if (error) console.error(`[teams] Could not log ${action} for team ${teamId}:`, error.message);
}

/** Loads a team the actor may act on with `action`, or null (missing and out of scope look the same). */
async function loadTeamFor(actor: Actor, teamId: string, action: TeamAction): Promise<TeamRow | null> {
  if (actor.kind === "member" && teamId !== actor.teamId) return null;
  const team = await getTeam(teamId);
  if (!team || !can(actor, action, { teamId: team.id })) return null;
  return team;
}

/** Loads a member in the actor's scope: any member for a Dioshift admin, own team only for a member. */
async function loadMemberInScope(actor: Actor, memberId: string): Promise<MemberRow | null> {
  const member = await getMember(memberId);
  if (!member) return null;
  if (actor.kind === "member" && member.team_id !== actor.teamId) return null;
  return member;
}

/** "Can't be a member" checks shared by create, invite and email changes. */
async function emailProblem(address: string, exceptMemberId?: string): Promise<string | null> {
  if (await isAllowedAdmin(address)) {
    return `${address} is a Dioshift admin. One email can't be both a Dioshift admin and a team member.`;
  }
  if (await isMemberEmailTaken(address, exceptMemberId)) {
    return `${address} is already on a team. Each email can be on one team only.`;
  }
  return null;
}

async function newSlugFor(name: string): Promise<string> {
  return generateSlug(name, isSlugTaken);
}

// ---------------------------------------------------------------------------
// Teams
// ---------------------------------------------------------------------------

const createTeamSchema = z.object({
  name: teamName,
  wholesaleCpm: z.string().trim().min(1, "Enter the wholesale CPM."),
  adminName: personName,
  adminEmail: email,
});

export interface CreatedTeam {
  teamId: string;
  teamName: string;
  adminEmail: string;
}

/** Dioshift admins only. The team, its first team admin and the first wholesale rate, in one transaction. */
export async function createTeam(actor: Actor, input: Record<string, string>): Promise<MutationResult<CreatedTeam>> {
  if (!can(actor, "team.create")) return fail(NOT_ALLOWED);
  const parsed = createTeamSchema.safeParse(input);
  if (!parsed.success) return fail(firstIssue(parsed.error));
  const { name, adminName, adminEmail } = parsed.data;

  const wholesale = parseDollarsToCents(parsed.data.wholesaleCpm);
  if (wholesale === null) return fail("Enter the wholesale CPM in dollars, for example 15 or 15.50.");
  const cpmProblem = wholesaleCpmProblem(wholesale);
  if (cpmProblem) return fail(cpmProblem);

  try {
    const problem = await emailProblem(adminEmail);
    if (problem) return fail(problem);
    const slug = await newSlugFor(adminName);

    const { data, error } = await getSupabaseAdmin().rpc("create_team", {
      p_name: name,
      p_wholesale_cpm_cents: wholesale,
      p_admin_email: adminEmail,
      p_admin_name: adminName,
      p_admin_slug: slug,
      p_actor: actorEmail(actor),
    });
    if (isUniqueViolation(error)) return fail(`${adminEmail} is already on a team, or the link name was just taken. Try again.`);
    if (error || typeof data !== "string") {
      console.error("[teams] create_team failed:", error?.message);
      return fail(SOMETHING_WRONG);
    }
    return done(`Created ${name}.`, { teamId: data, teamName: name, adminEmail });
  } catch (err) {
    console.error("[teams] Could not create a team:", err);
    return fail(SOMETHING_WRONG);
  }
}

const renameSchema = z.object({ teamId: uuid, name: teamName });

/** Dioshift admins, or a team admin for their own team. */
export async function renameTeam(actor: Actor, input: Record<string, string>): Promise<MutationResult> {
  const parsed = renameSchema.safeParse(input);
  if (!parsed.success) return fail(firstIssue(parsed.error));
  try {
    const team = await loadTeamFor(actor, parsed.data.teamId, "team.rename");
    if (!team) return fail(actor.kind === "member" ? NOT_ALLOWED : TEAM_NOT_FOUND);
    if (team.name === parsed.data.name) return done("No change.", undefined);

    const { data, error } = await getSupabaseAdmin()
      .from("reseller_teams")
      .update({ name: parsed.data.name })
      .eq("id", team.id)
      .eq("name", team.name)
      .select("id");
    if (error) throw new Error(error.message);
    if (!data?.length) return fail("Nothing was saved because the team just changed. Refresh the page and try again.");
    await logTeamActivity(team.id, null, actor, "team_renamed", { from: team.name, to: parsed.data.name });
    return done(`Renamed to ${parsed.data.name}.`, undefined);
  } catch (err) {
    console.error("[teams] Could not rename a team:", err);
    return fail(SOMETHING_WRONG);
  }
}

const paymentContactSchema = z.object({
  teamId: uuid,
  email: z.union([z.literal(""), email]),
});

/** Dioshift admins only. Any email, or blank to clear it. */
export async function setPaymentContact(actor: Actor, input: Record<string, string>): Promise<MutationResult> {
  if (!can(actor, "team.setPaymentContact")) return fail(NOT_ALLOWED);
  const parsed = paymentContactSchema.safeParse({ ...input, email: (input.email ?? "").trim() });
  if (!parsed.success) return fail(firstIssue(parsed.error));
  const value = parsed.data.email === "" ? null : parsed.data.email;
  try {
    const team = await getTeam(parsed.data.teamId);
    if (!team) return fail(TEAM_NOT_FOUND);
    if (team.payment_contact_email === value) return done("No change.", undefined);
    const { error } = await getSupabaseAdmin().from("reseller_teams").update({ payment_contact_email: value }).eq("id", team.id);
    if (error) throw new Error(error.message);
    await logTeamActivity(team.id, null, actor, "payment_contact_changed", { from: team.payment_contact_email, to: value });
    return done(value ? `Statements will go to ${value}.` : "Payment contact cleared. Statements go to the team's admins.", undefined);
  } catch (err) {
    console.error("[teams] Could not set the payment contact:", err);
    return fail(SOMETHING_WRONG);
  }
}

const defaultShareSchema = z.object({ teamId: uuid, percent: z.string().trim().min(1, "Enter a share, for example 50.") });

/** Dioshift admins, or a team admin for their own team. Takes effect now. */
export async function setDefaultShare(actor: Actor, input: Record<string, string>): Promise<MutationResult> {
  const parsed = defaultShareSchema.safeParse(input);
  if (!parsed.success) return fail(firstIssue(parsed.error));
  const bps = parsePercentToBps(parsed.data.percent);
  if (bps === null) return fail("Enter a share from 0 to 100, for example 50.");
  try {
    const team = await loadTeamFor(actor, parsed.data.teamId, "rate.setDefaultShare");
    if (!team) return fail(actor.kind === "member" ? NOT_ALLOWED : TEAM_NOT_FOUND);
    if (team.default_rep_share_bps === bps) return done("No change.", undefined);
    const { error } = await getSupabaseAdmin().rpc("set_commission_rate", {
      p_team_id: team.id,
      p_member_id: null,
      p_kind: "rep_share",
      p_value: bps,
      p_effective_at: null,
      p_actor: actorEmail(actor),
    });
    if (error) throw new Error(error.message);
    return done(`Default share set to ${formatBps(bps)}.`, undefined);
  } catch (err) {
    console.error("[teams] Could not set the default share:", err);
    return fail(SOMETHING_WRONG);
  }
}

const deactivateTeamSchema = z.object({
  teamId: uuid,
  moveTo: z.union([z.literal("house"), uuid]),
});

export interface DeactivatedTeam {
  team: TeamRow;
  clientsMoved: number;
  movedToName: string | null;
  /** Team admins who were active before (for email 14). */
  teamAdminEmails: string[];
}

/** Dioshift admins only. Turns the team and its members off and moves its clients (House by default). */
export async function deactivateTeam(actor: Actor, input: Record<string, string>): Promise<MutationResult<DeactivatedTeam>> {
  if (!can(actor, "team.deactivate")) return fail(NOT_ALLOWED);
  const parsed = deactivateTeamSchema.safeParse({ moveTo: "house", ...input });
  if (!parsed.success) return fail(firstIssue(parsed.error));
  const moveTo = parsed.data.moveTo === "house" ? null : parsed.data.moveTo;
  try {
    const team = await getTeam(parsed.data.teamId);
    if (!team) return fail(TEAM_NOT_FOUND);
    if (!team.active) return fail("This team is already turned off.");

    let movedToName: string | null = null;
    if (moveTo) {
      const target = await getTeam(moveTo);
      if (!target || !target.active || target.id === team.id) return fail("Pick an active team to move the clients to, or House.");
      movedToName = target.name;
    }

    const db = getSupabaseAdmin();
    const { data: admins, error: adminsError } = await db
      .from("reseller_members")
      .select("email")
      .eq("team_id", team.id)
      .eq("role", "team_admin")
      .eq("active", true);
    if (adminsError) throw new Error(adminsError.message);

    const { data, error } = await db.rpc("deactivate_team", { p_team_id: team.id, p_move_to_team_id: moveTo, p_actor: actorEmail(actor) });
    if (error) throw new Error(error.message);
    if (data === null) return fail("This team is already turned off.");

    const clientsMoved = Number(data) || 0;
    return done(`Turned off ${team.name}. ${clientsMoved} ${clientsMoved === 1 ? "client" : "clients"} moved to ${movedToName ?? "House"}.`, {
      team,
      clientsMoved,
      movedToName,
      teamAdminEmails: ((admins ?? []) as { email: string }[]).map((a) => a.email),
    });
  } catch (err) {
    console.error("[teams] Could not deactivate a team:", err);
    return fail(SOMETHING_WRONG);
  }
}

/** Dioshift admins only. Members the team deactivation turned off come back; clients stay where they are. */
export async function reactivateTeam(actor: Actor, input: Record<string, string>): Promise<MutationResult> {
  if (!can(actor, "team.reactivate")) return fail(NOT_ALLOWED);
  const parsed = z.object({ teamId: uuid }).safeParse(input);
  if (!parsed.success) return fail(firstIssue(parsed.error));
  try {
    const { data, error } = await getSupabaseAdmin().rpc("reactivate_team", { p_team_id: parsed.data.teamId, p_actor: actorEmail(actor) });
    if (error) throw new Error(error.message);
    if (data !== true) return fail("This team is already on, or wasn't found.");
    return done("Turned the team back on. Its clients stay where they are.", undefined);
  } catch (err) {
    console.error("[teams] Could not reactivate a team:", err);
    return fail(SOMETHING_WRONG);
  }
}

// ---------------------------------------------------------------------------
// Members
// ---------------------------------------------------------------------------

const inviteSchema = z.object({ teamId: uuid, name: personName, email, phone: phone.optional(), role });

export interface InvitedMember {
  member: Pick<MemberRow, "id" | "email" | "display_name" | "role">;
  teamName: string;
}

/** Dioshift admins (any team), or a team admin for their own team (reps and team admins). */
export async function inviteMember(actor: Actor, input: Record<string, string>): Promise<MutationResult<InvitedMember>> {
  const parsed = inviteSchema.safeParse({ phone: "", ...input });
  if (!parsed.success) return fail(firstIssue(parsed.error));
  const { teamId, name, email: address, role: newRole } = parsed.data;
  try {
    if (actor.kind === "member" && teamId !== actor.teamId) return fail(NOT_ALLOWED);
    const team = await getTeam(teamId);
    if (!team) return fail(TEAM_NOT_FOUND);
    if (!can(actor, "member.invite", { teamId: team.id, role: newRole })) return fail(NOT_ALLOWED);
    if (!team.active) return fail("This team is turned off. Turn it back on before adding people.");

    const problem = await emailProblem(address);
    if (problem) return fail(problem);
    const slug = await newSlugFor(name);

    const { data, error } = await getSupabaseAdmin()
      .from("reseller_members")
      .insert({
        team_id: team.id,
        email: address,
        display_name: name,
        phone: parsed.data.phone ?? null,
        role: newRole,
        slug,
        invited_by: actorEmail(actor),
      })
      .select("id, email, display_name, role")
      .single<Pick<MemberRow, "id" | "email" | "display_name" | "role">>();
    if (isUniqueViolation(error)) return fail(`${address} is already on a team, or the link name was just taken. Try again.`);
    if (error || !data) throw new Error(error?.message ?? "No row returned");

    await logTeamActivity(team.id, data.id, actor, "member_added", { role: newRole, name });
    return done(`Added ${name}. We emailed them how to sign in.`, { member: data, teamName: team.name });
  } catch (err) {
    console.error("[teams] Could not add a member:", err);
    return fail(SOMETHING_WRONG);
  }
}

const profileSchema = z.object({ memberId: uuid, name: personName, phone });

/** Self, a team admin for their reps, or a Dioshift admin. */
export async function updateMemberProfile(actor: Actor, input: Record<string, string>): Promise<MutationResult> {
  const parsed = profileSchema.safeParse({ phone: "", ...input });
  if (!parsed.success) return fail(firstIssue(parsed.error));
  try {
    const member = await loadMemberInScope(actor, parsed.data.memberId);
    if (!member) return fail(MEMBER_NOT_FOUND);
    if (!can(actor, "member.editProfile", { teamId: member.team_id, memberId: member.id, role: member.role })) return fail(NOT_ALLOWED);
    if (member.display_name === parsed.data.name && member.phone === parsed.data.phone) return done("No change.", undefined);

    let query = getSupabaseAdmin()
      .from("reseller_members")
      .update({ display_name: parsed.data.name, phone: parsed.data.phone })
      .eq("id", member.id)
      .eq("team_id", member.team_id);
    // A team admin editing a rep: the rep must still be a rep when the update lands.
    if (actor.kind === "member" && member.id !== actor.memberId) query = query.eq("role", "rep");
    const { data, error } = await query.select("id");
    if (error) throw new Error(error.message);
    if (!data?.length) return fail("Nothing was saved because this person just changed. Refresh the page and try again.");

    await logTeamActivity(member.team_id, member.id, actor, "member_updated", {
      name: parsed.data.name !== member.display_name ? parsed.data.name : null,
      phone_changed: parsed.data.phone !== member.phone,
    });
    return done("Saved.", undefined);
  } catch (err) {
    console.error("[teams] Could not update a member:", err);
    return fail(SOMETHING_WRONG);
  }
}

const activeSchema = z.object({ memberId: uuid, active: z.enum(["true", "false"]) });

/**
 * Deactivate or reactivate. Dioshift admins: anyone. Team admins: their
 * team's reps only (never another team admin, never themselves).
 * Moving a deactivated rep's clients arrives with clients in stage 3.
 */
export async function setMemberActive(actor: Actor, input: Record<string, string>): Promise<MutationResult<MemberRow>> {
  const parsed = activeSchema.safeParse(input);
  if (!parsed.success) return fail(firstIssue(parsed.error));
  const active = parsed.data.active === "true";
  const action: TeamAction = active ? "member.reactivate" : "member.deactivate";
  try {
    const member = await loadMemberInScope(actor, parsed.data.memberId);
    if (!member) return fail(MEMBER_NOT_FOUND);
    if (!can(actor, action, { teamId: member.team_id, memberId: member.id, role: member.role })) return fail(NOT_ALLOWED);
    if (member.active === active) return done(active ? "Already active." : "Already turned off.", member);

    if (active) {
      const team = await getTeam(member.team_id);
      if (!team?.active) return fail("This team is turned off. Turn the team back on first.");
      if (await isAllowedAdmin(member.email)) return fail(`${member.email} is now a Dioshift admin, so they can't be a team member too.`);
    }

    let query = getSupabaseAdmin()
      .from("reseller_members")
      .update(
        active
          ? { active: true, deactivated_at: null, deactivated_by: null }
          : { active: false, deactivated_at: new Date().toISOString(), deactivated_by: actorEmail(actor) },
      )
      .eq("id", member.id)
      .eq("team_id", member.team_id)
      .eq("active", !active);
    if (actor.kind === "member") query = query.eq("role", "rep");
    const { data, error } = await query.select("id");
    if (error) throw new Error(error.message);
    if (!data?.length) return fail("Nothing was saved because this person just changed. Refresh the page and try again.");

    await logTeamActivity(member.team_id, member.id, actor, active ? "member_reactivated" : "member_deactivated");
    return done(
      active ? `${member.display_name} can sign in again.` : `Turned off ${member.display_name}. They lose access on their next click.`,
      member,
    );
  } catch (err) {
    console.error("[teams] Could not change a member's access:", err);
    return fail(SOMETHING_WRONG);
  }
}

const roleSchema = z.object({ memberId: uuid, role });

/** Promote a rep to team admin or demote a team admin to rep. Dioshift admins only. */
export async function setMemberRole(actor: Actor, input: Record<string, string>): Promise<MutationResult> {
  const parsed = roleSchema.safeParse(input);
  if (!parsed.success) return fail(firstIssue(parsed.error));
  const newRole: MemberRole = parsed.data.role;
  try {
    const member = await loadMemberInScope(actor, parsed.data.memberId);
    if (!member) return fail(MEMBER_NOT_FOUND);
    const action: TeamAction = newRole === "team_admin" ? "member.promote" : "member.demote";
    if (!can(actor, action, { teamId: member.team_id, memberId: member.id, role: member.role })) return fail(NOT_ALLOWED);
    if (member.role === newRole) return done("No change.", undefined);

    const { data, error } = await getSupabaseAdmin()
      .from("reseller_members")
      .update({ role: newRole })
      .eq("id", member.id)
      .eq("role", member.role)
      .select("id");
    if (error) throw new Error(error.message);
    if (!data?.length) return fail("Nothing was saved because this person just changed. Refresh the page and try again.");

    await logTeamActivity(member.team_id, member.id, actor, "member_role_changed", { from: member.role, to: newRole });
    return done(newRole === "team_admin" ? `${member.display_name} is now a team admin.` : `${member.display_name} is now a rep.`, undefined);
  } catch (err) {
    console.error("[teams] Could not change a member's role:", err);
    return fail(SOMETHING_WRONG);
  }
}

const emailChangeSchema = z.object({ memberId: uuid, email });

/** Dioshift admins only. The member's current session ends on their next request (the email no longer matches). */
export async function changeMemberEmail(actor: Actor, input: Record<string, string>): Promise<MutationResult> {
  if (!can(actor, "member.changeEmail")) return fail(NOT_ALLOWED);
  const parsed = emailChangeSchema.safeParse(input);
  if (!parsed.success) return fail(firstIssue(parsed.error));
  try {
    const member = await getMember(parsed.data.memberId);
    if (!member) return fail(MEMBER_NOT_FOUND);
    if (member.email === parsed.data.email) return done("No change.", undefined);
    const problem = await emailProblem(parsed.data.email, member.id);
    if (problem) return fail(problem);

    const { data, error } = await getSupabaseAdmin()
      .from("reseller_members")
      .update({ email: parsed.data.email })
      .eq("id", member.id)
      .eq("email", member.email)
      .select("id");
    if (isUniqueViolation(error)) return fail(`${parsed.data.email} is already on a team.`);
    if (error) throw new Error(error.message);
    if (!data?.length) return fail("Nothing was saved because this person just changed. Refresh the page and try again.");

    await logTeamActivity(member.team_id, member.id, actor, "member_email_changed", { from: member.email, to: parsed.data.email });
    return done(`Email changed to ${parsed.data.email}. They sign in with the new address from now on.`, undefined);
  } catch (err) {
    console.error("[teams] Could not change a member's email:", err);
    return fail(SOMETHING_WRONG);
  }
}

const slugChangeSchema = z.object({ memberId: uuid, slug: z.string().trim().toLowerCase() });

/** Dioshift admins only. The old slug keeps working (slug history). */
export async function changeMemberSlug(actor: Actor, input: Record<string, string>): Promise<MutationResult> {
  if (!can(actor, "member.changeSlug")) return fail(NOT_ALLOWED);
  const parsed = slugChangeSchema.safeParse(input);
  if (!parsed.success) return fail(firstIssue(parsed.error));
  const slug = parsed.data.slug;
  if (!isValidSlug(slug)) {
    return fail("Use 3 to 40 lowercase letters, numbers and single hyphens, starting and ending with a letter or number. Some words are reserved.");
  }
  try {
    const member = await getMember(parsed.data.memberId);
    if (!member) return fail(MEMBER_NOT_FOUND);
    if (member.slug === slug) return done("No change.", undefined);

    const { data, error } = await getSupabaseAdmin().rpc("change_member_slug", {
      p_member_id: member.id,
      p_new_slug: slug,
      p_actor: actorEmail(actor),
    });
    if (isUniqueViolation(error)) return fail(`The link name "${slug}" is taken.`);
    if (error) throw new Error(error.message);
    if (data !== true) return fail("Nothing was saved because this person just changed. Refresh the page and try again.");
    return done(`Link name changed to ${slug}. The old one keeps working.`, undefined);
  } catch (err) {
    console.error("[teams] Could not change a member's slug:", err);
    return fail(SOMETHING_WRONG);
  }
}
