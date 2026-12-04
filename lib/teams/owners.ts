import "server-only";
import { getSupabaseAdmin } from "@/lib/supabase-admin";
import { soldByLabel } from "@/lib/teams/names";

/*
 * The team and rep behind a client (or a message), for the rep and team
 * admin emails (plan 8.1) and Dioshift's "Sold by" lines. Names are looked up
 * now, never stored on the client.
 */

export interface OwnerRep {
  id: string;
  displayName: string;
  email: string;
  phone: string | null;
  active: boolean;
}

export interface Owner {
  team: { id: string; name: string; active: boolean };
  /** The client's rep, active or not. Null for "team, no rep". */
  rep: OwnerRep | null;
  /** Active team admins of the team. */
  teamAdmins: { id: string; email: string; displayName: string }[];
}

/** Loads the owner. Null for House (no team) or a team that no longer exists. Throws on database errors. */
export async function loadOwner(teamId: string | null, repId: string | null): Promise<Owner | null> {
  if (!teamId) return null;
  const db = getSupabaseAdmin();
  const [team, members] = await Promise.all([
    db.from("reseller_teams").select("id, name, active").eq("id", teamId).maybeSingle<{ id: string; name: string; active: boolean }>(),
    db
      .from("reseller_members")
      .select("id, display_name, email, phone, role, active")
      .eq("team_id", teamId)
      .or(`role.eq.team_admin${repId ? `,id.eq.${repId}` : ""}`),
  ]);
  if (team.error) throw new Error(`Could not load team ${teamId}: ${team.error.message}`);
  if (members.error) throw new Error(`Could not load members of ${teamId}: ${members.error.message}`);
  if (!team.data) return null;

  const rows = (members.data ?? []) as {
    id: string;
    display_name: string;
    email: string;
    phone: string | null;
    role: string;
    active: boolean;
  }[];
  const rep = repId ? rows.find((m) => m.id === repId) : undefined;
  return {
    team: team.data,
    rep: rep ? { id: rep.id, displayName: rep.display_name, email: rep.email, phone: rep.phone, active: rep.active } : null,
    teamAdmins: rows
      .filter((m) => m.role === "team_admin" && m.active)
      .map((m) => ({ id: m.id, email: m.email, displayName: m.display_name })),
  };
}

/**
 * Who gets a rep email about a client: the rep, with the team admins copied.
 * With no active rep, the team admins. Nobody when the team is off.
 * A team admin who is also the client's rep gets it once.
 */
export function ownerRecipients(owner: Owner | null): { to: string[]; cc: string[] } | null {
  if (!owner || !owner.team.active) return null;
  const rep = owner.rep?.active ? owner.rep : null;
  const admins = owner.teamAdmins.filter((a) => a.id !== rep?.id).map((a) => a.email);
  if (rep) return { to: [rep.email], cc: admins };
  return admins.length ? { to: admins, cc: [] } : null;
}

/** "Mike Smith (Saga)", "Saga, no rep" or "House", for Dioshift emails and screens. */
export function ownerSoldBy(owner: Owner | null, teamId: string | null): string {
  if (!teamId) return "House";
  // Teams can't be deleted while they have clients, so this means the lookup failed.
  if (!owner) return "A team (name couldn't be loaded)";
  return soldByLabel({ teamName: owner.team.name, repName: owner.rep?.displayName ?? null });
}

/** loadOwner that never throws: emails still go out (without rep details) if the lookup fails. */
export async function loadOwnerSafely(teamId: string | null, repId: string | null, where: string): Promise<Owner | null> {
  try {
    return await loadOwner(teamId, repId);
  } catch (err) {
    console.error(`[owners] Could not load the team and rep for ${where}:`, err);
    return null;
  }
}
