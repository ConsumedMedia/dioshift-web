import "server-only";
import { getSupabaseAdmin } from "@/lib/supabase-admin";
import {
  MEMBER_COLUMNS,
  TEAM_COLUMNS,
  type MemberRow,
  type RateChangeRow,
  type TeamActivityRow,
  type TeamRow,
} from "@/lib/teams/types";

/*
 * Team and member reads, unscoped. Dioshift admin pages call these after
 * requireAdmin(). Portal pages never import this file directly: they go
 * through lib/portal/data.ts, which scopes every read to the session.
 */

const MAX_TEAMS = 1000;
const MAX_MEMBERS = 2000;
const MAX_ACTIVITY = 300;

export async function getTeam(teamId: string): Promise<TeamRow | null> {
  const { data, error } = await getSupabaseAdmin()
    .from("reseller_teams")
    .select(TEAM_COLUMNS)
    .eq("id", teamId)
    .maybeSingle<TeamRow>();
  if (error) throw new Error(`Could not load team ${teamId}: ${error.message}`);
  return data ?? null;
}

export interface TeamListEntry {
  team: TeamRow;
  activeMembers: number;
  activeTeamAdmins: number;
}

/** Every team, active first, then by name, with member counts. */
export async function listTeams(): Promise<TeamListEntry[]> {
  const db = getSupabaseAdmin();
  const [teams, members] = await Promise.all([
    db.from("reseller_teams").select(TEAM_COLUMNS).order("active", { ascending: false }).order("name").limit(MAX_TEAMS),
    db.from("reseller_members").select("team_id, role").eq("active", true).limit(MAX_MEMBERS * 5),
  ]);
  if (teams.error) throw new Error(`Could not load teams: ${teams.error.message}`);
  if (members.error) throw new Error(`Could not load members: ${members.error.message}`);

  const counts = new Map<string, { all: number; admins: number }>();
  for (const m of (members.data ?? []) as { team_id: string; role: string }[]) {
    const c = counts.get(m.team_id) ?? { all: 0, admins: 0 };
    c.all++;
    if (m.role === "team_admin") c.admins++;
    counts.set(m.team_id, c);
  }
  return ((teams.data ?? []) as TeamRow[]).map((team) => ({
    team,
    activeMembers: counts.get(team.id)?.all ?? 0,
    activeTeamAdmins: counts.get(team.id)?.admins ?? 0,
  }));
}

/** Active teams other than `exceptId`, for "Move this team's clients to". */
export async function listActiveTeams(exceptId?: string): Promise<Pick<TeamRow, "id" | "name">[]> {
  let query = getSupabaseAdmin().from("reseller_teams").select("id, name").eq("active", true).order("name").limit(MAX_TEAMS);
  if (exceptId) query = query.neq("id", exceptId);
  const { data, error } = await query;
  if (error) throw new Error(`Could not load teams: ${error.message}`);
  return (data ?? []) as Pick<TeamRow, "id" | "name">[];
}

/** A team's members: active first, team admins first, then by name. */
export async function listMembers(teamId: string): Promise<MemberRow[]> {
  const { data, error } = await getSupabaseAdmin()
    .from("reseller_members")
    .select(MEMBER_COLUMNS)
    .eq("team_id", teamId)
    .order("active", { ascending: false })
    .order("role", { ascending: false }) // 'team_admin' sorts after 'rep', so descending puts admins first
    .order("display_name")
    .limit(MAX_MEMBERS);
  if (error) throw new Error(`Could not load members of ${teamId}: ${error.message}`);
  return (data ?? []) as MemberRow[];
}

export async function getMember(memberId: string): Promise<MemberRow | null> {
  const { data, error } = await getSupabaseAdmin()
    .from("reseller_members")
    .select(MEMBER_COLUMNS)
    .eq("id", memberId)
    .maybeSingle<MemberRow>();
  if (error) throw new Error(`Could not load member ${memberId}: ${error.message}`);
  return data ?? null;
}

/** A team's history, newest first. `teamAdminOnly` false leaves out rate changes. */
export async function listTeamActivity(teamId: string, { includeTeamAdminOnly }: { includeTeamAdminOnly: boolean }): Promise<TeamActivityRow[]> {
  let query = getSupabaseAdmin()
    .from("reseller_activity")
    .select("*")
    .eq("team_id", teamId)
    .order("created_at", { ascending: false })
    .limit(MAX_ACTIVITY);
  if (!includeTeamAdminOnly) query = query.eq("team_admin_only", false);
  const { data, error } = await query;
  if (error) throw new Error(`Could not load history for ${teamId}: ${error.message}`);
  return (data ?? []) as TeamActivityRow[];
}

/** A team's rate changes (team and member level), oldest first. */
export async function listRateChanges(teamId: string): Promise<RateChangeRow[]> {
  const { data, error } = await getSupabaseAdmin()
    .from("reseller_rate_changes")
    .select("*")
    .eq("team_id", teamId)
    .order("effective_at", { ascending: true })
    .order("created_at", { ascending: true })
    .limit(MAX_ACTIVITY);
  if (error) throw new Error(`Could not load rates for ${teamId}: ${error.message}`);
  return (data ?? []) as RateChangeRow[];
}

/** True if any member (active or not) has this email. */
export async function isMemberEmailTaken(email: string, exceptMemberId?: string): Promise<boolean> {
  let query = getSupabaseAdmin().from("reseller_members").select("id").eq("email", email);
  if (exceptMemberId) query = query.neq("id", exceptMemberId);
  const { data, error } = await query.limit(1);
  if (error) throw new Error(`Could not check member email: ${error.message}`);
  return (data ?? []).length > 0;
}

/** True if a slug is in use now or retired (old links keep working, so retired slugs stay taken). */
export async function isSlugTaken(slug: string): Promise<boolean> {
  const db = getSupabaseAdmin();
  const [current, retired] = await Promise.all([
    db.from("reseller_members").select("id").eq("slug", slug).limit(1),
    db.from("reseller_slug_history").select("slug").eq("slug", slug).limit(1),
  ]);
  if (current.error) throw new Error(`Could not check slug: ${current.error.message}`);
  if (retired.error) throw new Error(`Could not check slug: ${retired.error.message}`);
  return (current.data ?? []).length > 0 || (retired.data ?? []).length > 0;
}
