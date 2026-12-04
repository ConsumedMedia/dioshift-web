import "server-only";
import { isAllowedAdmin, normalizeEmail } from "@/lib/admin/auth";
import { getSupabaseAdmin } from "@/lib/supabase-admin";
import { MEMBER_COLUMNS, TEAM_COLUMNS, type MemberRow, type TeamRow } from "@/lib/teams/types";

/*
 * Who an email belongs to, for the shared /login. Dioshift admins first
 * (isAllowedAdmin, unchanged), then an active member of an active team.
 * Admins and members are kept apart when they are added (one email, one
 * account); if an email is somehow both, admin wins and we log a warning.
 */

export type Account =
  | { kind: "admin"; email: string }
  | { kind: "member"; email: string; member: MemberRow; team: TeamRow };

/** An active member in an active team, or null. Throws on database errors. */
export async function findActiveMember(email: string): Promise<{ member: MemberRow; team: TeamRow } | null> {
  const normalized = normalizeEmail(email);
  if (!normalized) return null;
  const db = getSupabaseAdmin();

  const { data: member, error } = await db
    .from("reseller_members")
    .select(MEMBER_COLUMNS)
    .eq("email", normalized)
    .eq("active", true)
    .maybeSingle<MemberRow>();
  if (error) throw new Error(`Could not look up member: ${error.message}`);
  if (!member) return null;

  const { data: team, error: teamError } = await db
    .from("reseller_teams")
    .select(TEAM_COLUMNS)
    .eq("id", member.team_id)
    .eq("active", true)
    .maybeSingle<TeamRow>();
  if (teamError) throw new Error(`Could not look up team: ${teamError.message}`);
  if (!team) return null;

  return { member, team };
}

/** The account for an email, or null if it has no access. Throws on database errors (callers fail closed). */
export async function resolveAccount(email: string): Promise<Account | null> {
  const normalized = normalizeEmail(email);
  if (!normalized) return null;

  const [admin, member] = await Promise.all([isAllowedAdmin(normalized), findActiveMember(normalized)]);
  if (admin) {
    if (member) console.warn("[auth] An email is both a Dioshift admin and a team member. Treating it as an admin.");
    return { kind: "admin", email: normalized };
  }
  if (member) return { kind: "member", email: normalized, ...member };
  return null;
}

/**
 * True if the email belongs to an active member. Used to keep admins and
 * members apart (addAdmin refuses an active member's email).
 */
export async function isActiveMemberEmail(email: string): Promise<boolean> {
  const { data, error } = await getSupabaseAdmin()
    .from("reseller_members")
    .select("id")
    .eq("email", normalizeEmail(email))
    .eq("active", true)
    .maybeSingle();
  if (error) throw new Error(`Could not look up member: ${error.message}`);
  return data !== null;
}
