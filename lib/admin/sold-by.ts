import "server-only";
import type { SignupRow } from "@/lib/signups";
import { getSupabaseAdmin } from "@/lib/supabase-admin";
import { soldByLabel } from "@/lib/teams/names";

/*
 * "Sold by" on /admin/clients and its CSV, and the Team and Rep filter
 * options. One query each for every team and member name, then looked up in
 * memory, like the rest of the clients list. Callers must have called
 * requireAdmin() first.
 */

const MAX_TEAMS = 1000;
const MAX_MEMBERS = 5000;

export interface DirectoryTeam {
  id: string;
  name: string;
  active: boolean;
}

export interface DirectoryMember {
  id: string;
  team_id: string;
  display_name: string;
  active: boolean;
}

export interface OwnerDirectory {
  teams: Map<string, DirectoryTeam>;
  members: Map<string, DirectoryMember>;
}

export async function loadOwnerDirectory(): Promise<OwnerDirectory> {
  const db = getSupabaseAdmin();
  const [teams, members] = await Promise.all([
    db.from("reseller_teams").select("id, name, active").order("name").limit(MAX_TEAMS),
    db.from("reseller_members").select("id, team_id, display_name, active").order("display_name").limit(MAX_MEMBERS),
  ]);
  if (teams.error) throw new Error(`Could not load team names: ${teams.error.message}`);
  if (members.error) throw new Error(`Could not load member names: ${members.error.message}`);
  return {
    teams: new Map(((teams.data ?? []) as DirectoryTeam[]).map((t) => [t.id, t])),
    members: new Map(((members.data ?? []) as DirectoryMember[]).map((m) => [m.id, m])),
  };
}

/** "Mike Smith (Saga)", "Saga, no rep" or "House". */
export function soldByOf(row: Pick<SignupRow, "team_id" | "rep_id">, dir: OwnerDirectory): string {
  if (!row.team_id) return "House";
  const team = dir.teams.get(row.team_id);
  const rep = row.rep_id ? dir.members.get(row.rep_id) : undefined;
  return soldByLabel({ teamName: team?.name ?? "Unknown team", repName: rep?.display_name ?? null });
}

/** A member's name, or null. */
export function memberName(id: string | null, dir: OwnerDirectory): string | null {
  return id ? (dir.members.get(id)?.display_name ?? null) : null;
}

/** Options for the Team and Rep filters: teams by name, members grouped under their team. */
export function filterOptions(dir: OwnerDirectory): {
  teams: { id: string; name: string; active: boolean }[];
  members: { id: string; name: string; teamName: string; active: boolean }[];
} {
  const teams = [...dir.teams.values()].sort((a, b) => a.name.localeCompare(b.name, "en", { sensitivity: "base" }));
  const members = [...dir.members.values()]
    .map((m) => ({ id: m.id, name: m.display_name, teamName: dir.teams.get(m.team_id)?.name ?? "", active: m.active }))
    .sort((a, b) => a.teamName.localeCompare(b.teamName, "en", { sensitivity: "base" }) || a.name.localeCompare(b.name, "en", { sensitivity: "base" }));
  return { teams: teams.map((t) => ({ id: t.id, name: t.name, active: t.active })), members };
}
