import "server-only";
import { notFound } from "next/navigation";
import type { PortalSession } from "@/lib/auth/portal-session";
import { scopeMembers, scopeTeam } from "@/lib/portal/scope";
import { getSupabaseAdmin } from "@/lib/supabase-admin";
import type { MemberRole } from "@/lib/teams/types";

/*
 * Every portal read. Each function takes the session first and starts from a
 * scoped query (lib/portal/scope.ts) with a fixed column list. Pages under
 * app/portal can't import lib/supabase-admin or lib/admin/data (lint rule),
 * so this file is the only way they reach the database.
 *
 * Team-admin-only reads check the role themselves (notFound for a rep), so
 * a page that forgets requireTeamAdmin still can't leak.
 */

const MAX_MEMBERS = 500;

function assertTeamAdmin(s: PortalSession): void {
  if (s.role !== "team_admin") notFound();
}

// ---------------------------------------------------------------------------
// The team
// ---------------------------------------------------------------------------

/** What a team admin sees about their team. Reps never get this type. */
export interface TeamAdminTeamView {
  id: string;
  name: string;
  wholesaleCpmCents: number;
  defaultRepShareBps: number | null;
}

const TEAM_ADMIN_TEAM_COLUMNS: string = "id, name, wholesale_cpm_cents, default_rep_share_bps";

export async function getTeamForTeamAdmin(s: PortalSession): Promise<TeamAdminTeamView> {
  assertTeamAdmin(s);
  const query = getSupabaseAdmin().from("reseller_teams").select(TEAM_ADMIN_TEAM_COLUMNS).eq("active", true);
  const { data, error } = await scopeTeam(query, s).maybeSingle<{
    id: string;
    name: string;
    wholesale_cpm_cents: number;
    default_rep_share_bps: number | null;
  }>();
  if (error) throw new Error(`Could not load team: ${error.message}`);
  if (!data) notFound();
  return {
    id: data.id,
    name: data.name,
    wholesaleCpmCents: data.wholesale_cpm_cents,
    defaultRepShareBps: data.default_rep_share_bps,
  };
}

/** What a rep sees about their team: its name. Kept as its own type so nothing else can be added by accident. */
export interface RepTeamView {
  name: string;
}

export async function getTeamForRep(s: PortalSession): Promise<RepTeamView> {
  const query = getSupabaseAdmin().from("reseller_teams").select("name").eq("active", true);
  const { data, error } = await scopeTeam(query, s).maybeSingle<{ name: string }>();
  if (error) throw new Error(`Could not load team: ${error.message}`);
  if (!data) notFound();
  return { name: data.name };
}

// ---------------------------------------------------------------------------
// Members
// ---------------------------------------------------------------------------

/** A member as the portal shows them. No rates, no Stripe, no audit fields. */
export interface PortalMemberView {
  id: string;
  displayName: string;
  email: string;
  phone: string | null;
  role: MemberRole;
  active: boolean;
  createdAt: string;
  lastSignInAt: string | null;
}

const PORTAL_MEMBER_COLUMNS: string = "id, display_name, email, phone, role, active, created_at, last_sign_in_at";

interface PortalMemberRow {
  id: string;
  display_name: string;
  email: string;
  phone: string | null;
  role: MemberRole;
  active: boolean;
  created_at: string;
  last_sign_in_at: string | null;
}

function toMemberView(row: PortalMemberRow): PortalMemberView {
  return {
    id: row.id,
    displayName: row.display_name,
    email: row.email,
    phone: row.phone,
    role: row.role,
    active: row.active,
    createdAt: row.created_at,
    lastSignInAt: row.last_sign_in_at,
  };
}

/** The team's members (team admins only): active first, team admins first, then by name. */
export async function listTeamMembers(s: PortalSession): Promise<PortalMemberView[]> {
  assertTeamAdmin(s);
  const query = getSupabaseAdmin().from("reseller_members").select(PORTAL_MEMBER_COLUMNS);
  const { data, error } = await scopeMembers(query, s)
    .order("active", { ascending: false })
    .order("role", { ascending: false })
    .order("display_name")
    .limit(MAX_MEMBERS);
  if (error) throw new Error(`Could not load members: ${error.message}`);
  return ((data ?? []) as unknown as PortalMemberRow[]).map(toMemberView);
}

/** One member of the team (team admins only), or null if it isn't in the team. */
export async function getTeamMember(s: PortalSession, memberId: string): Promise<PortalMemberView | null> {
  assertTeamAdmin(s);
  if (!/^[0-9a-f-]{36}$/i.test(memberId)) return null;
  const query = getSupabaseAdmin().from("reseller_members").select(PORTAL_MEMBER_COLUMNS);
  const { data, error } = await scopeMembers(query, s)
    .eq("id", memberId)
    .maybeSingle<PortalMemberRow>();
  if (error) throw new Error(`Could not load member: ${error.message}`);
  return data ? toMemberView(data) : null;
}

/** The signed-in member's own record, for /portal/account. */
export async function getMyAccount(s: PortalSession): Promise<PortalMemberView> {
  const { data, error } = await getSupabaseAdmin()
    .from("reseller_members")
    .select(PORTAL_MEMBER_COLUMNS)
    .eq("team_id", s.teamId)
    .eq("id", s.memberId)
    .maybeSingle<PortalMemberRow>();
  if (error) throw new Error(`Could not load your account: ${error.message}`);
  if (!data) notFound();
  return toMemberView(data);
}

/** Counts for the overview. Team admins: the team. Reps: just themselves. */
export async function countActiveMembers(s: PortalSession): Promise<{ teamAdmins: number; reps: number }> {
  const query = getSupabaseAdmin().from("reseller_members").select("role").eq("active", true);
  const { data, error } = await scopeMembers(query, s).limit(MAX_MEMBERS);
  if (error) throw new Error(`Could not count members: ${error.message}`);
  const rows = (data ?? []) as { role: MemberRole }[];
  return {
    teamAdmins: rows.filter((r) => r.role === "team_admin").length,
    reps: rows.filter((r) => r.role === "rep").length,
  };
}

// ---------------------------------------------------------------------------
// Selling: rep links (stage 2)
// ---------------------------------------------------------------------------

/** A member whose rep link the session may view. No email, rates or anything else. */
export interface LinkMemberView {
  id: string;
  displayName: string;
  slug: string;
  role: MemberRole;
}

/**
 * Whose links the session may view: a rep, only their own; a team admin,
 * every active member of their team (plan 2.1, "Rep link and QR code").
 */
export async function listLinkMembers(s: PortalSession): Promise<LinkMemberView[]> {
  const query = getSupabaseAdmin().from("reseller_members").select("id, display_name, slug, role").eq("active", true);
  const { data, error } = await scopeMembers(query, s).order("display_name").limit(MAX_MEMBERS);
  if (error) throw new Error(`Could not load links: ${error.message}`);
  return ((data ?? []) as { id: string; display_name: string; slug: string; role: MemberRole }[]).map((m) => ({
    id: m.id,
    displayName: m.display_name,
    slug: m.slug,
    role: m.role,
  }));
}

/** The team's price book ("standard" today), for the packages a link can point to. */
export async function getMyPriceBookName(s: PortalSession): Promise<string> {
  const query = getSupabaseAdmin().from("reseller_teams").select("price_book").eq("active", true);
  const { data, error } = await scopeTeam(query, s).maybeSingle<{ price_book: string }>();
  if (error) throw new Error(`Could not load the price book: ${error.message}`);
  if (!data) notFound();
  return data.price_book;
}
