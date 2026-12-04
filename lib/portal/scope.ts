import type { PortalSession } from "@/lib/auth/portal-session";

/*
 * The one place portal queries get their scope (plan 2.2). Scope comes only
 * from the session, never from ids sent by the browser. Detail reads put the
 * id AND the scope in the same query, so an out-of-scope id returns nothing
 * and the page shows the normal 404.
 *
 * Stage 1 has members only. Stage 3 adds scopeSignups and scopeMessages here
 * (team_id, plus rep_id for reps).
 */

/** Any query builder with eq() returning itself (supabase-js filter builders do). */
interface Filterable {
  eq(column: string, value: string): unknown;
}

/**
 * Members a session may see: the whole team for a team admin, only
 * themselves for a rep.
 */
export function scopeMembers<Q extends Filterable>(query: Q, s: PortalSession): Q {
  const scoped = query.eq("team_id", s.teamId) as Q;
  return s.role === "rep" ? (scoped.eq("id", s.memberId) as Q) : scoped;
}

/** The session's own team, for any role. What each role may see of it is limited by the columns selected. */
export function scopeTeam<Q extends Filterable>(query: Q, s: PortalSession): Q {
  return query.eq("id", s.teamId) as Q;
}
