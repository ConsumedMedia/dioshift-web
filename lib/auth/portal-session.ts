import "server-only";
import { normalizeEmail } from "@/lib/admin/auth";
import { verifyPortalToken } from "@/lib/auth/session-token";
import { getSupabaseAdmin } from "@/lib/supabase-admin";
import type { MemberActor } from "@/lib/teams/permissions";
import type { MemberRole } from "@/lib/teams/types";

/*
 * The portal session object. Everything a portal page or action is allowed
 * to see is scoped from this, never from ids sent by the browser (plan 2.2).
 *
 * Kept apart from lib/auth/portal.ts (which reads the cookie) so the database
 * scope tests can load sessions from signed tokens without a request.
 */

export interface PortalSession {
  memberId: string;
  teamId: string;
  role: MemberRole;
  email: string;
  displayName: string;
  teamName: string;
  /** For the "set your default share" banner. Team admins only care. */
  teamHasDefaultShare: boolean;
}

/**
 * Verifies a portal token, then loads the member fresh from the database:
 * active, same email as the token, in an active team. Null otherwise. The
 * role comes from the database, so a demotion takes effect on the next request.
 * Throws on database errors (callers fail closed).
 */
export async function loadPortalSession(token: string | undefined | null): Promise<PortalSession | null> {
  const claims = await verifyPortalToken(token);
  if (!claims) return null;
  if (!/^[0-9a-f-]{36}$/i.test(claims.mid)) return null;

  const db = getSupabaseAdmin();
  const { data: member, error } = await db
    .from("reseller_members")
    .select("id, team_id, email, display_name, role, active")
    .eq("id", claims.mid)
    .eq("active", true)
    .maybeSingle<{ id: string; team_id: string; email: string; display_name: string; role: MemberRole; active: boolean }>();
  if (error) throw new Error(`Could not load portal member: ${error.message}`);
  if (!member || member.email !== normalizeEmail(claims.email)) return null;

  const { data: team, error: teamError } = await db
    .from("reseller_teams")
    .select("id, name, default_rep_share_bps")
    .eq("id", member.team_id)
    .eq("active", true)
    .maybeSingle<{ id: string; name: string; default_rep_share_bps: number | null }>();
  if (teamError) throw new Error(`Could not load portal team: ${teamError.message}`);
  if (!team) return null;

  return {
    memberId: member.id,
    teamId: team.id,
    role: member.role,
    email: member.email,
    displayName: member.display_name,
    teamName: team.name,
    teamHasDefaultShare: team.default_rep_share_bps !== null,
  };
}

/** The session as an actor for permission checks (lib/teams/permissions.ts). */
export function memberActor(session: PortalSession): MemberActor {
  return {
    kind: "member",
    memberId: session.memberId,
    teamId: session.teamId,
    role: session.role,
    email: session.email,
    displayName: session.displayName,
  };
}
