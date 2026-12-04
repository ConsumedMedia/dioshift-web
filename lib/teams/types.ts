/*
 * Teams and members: row shapes and labels. No server imports, so Client
 * Components can use the types and labels.
 */

export type MemberRole = "team_admin" | "rep";

export const MEMBER_ROLES: readonly MemberRole[] = ["team_admin", "rep"];

/** The team's default name, until a team admin or Dioshift admin renames it. */
export const DEFAULT_TEAM_NAME = "Team";

export const TEAM_NAME_MAX = 40;
export const MEMBER_NAME_MAX = 80;
export const PHONE_MAX = 40;

/** public.reseller_teams, every column the app reads. */
export interface TeamRow {
  id: string;
  name: string;
  active: boolean;
  wholesale_cpm_cents: number;
  default_rep_share_bps: number | null;
  payment_contact_email: string | null;
  price_book: string;
  created_at: string;
  updated_at: string;
  created_by: string;
  deactivated_at: string | null;
  deactivated_by: string | null;
}

/** public.reseller_members, every column the app reads. */
export interface MemberRow {
  id: string;
  team_id: string;
  email: string;
  display_name: string;
  phone: string | null;
  role: MemberRole;
  slug: string;
  rep_share_override_bps: number | null;
  active: boolean;
  invited_by: string;
  created_at: string;
  updated_at: string;
  deactivated_at: string | null;
  deactivated_by: string | null;
  last_sign_in_at: string | null;
}

export const TEAM_COLUMNS =
  "id, name, active, wholesale_cpm_cents, default_rep_share_bps, payment_contact_email, price_book, created_at, updated_at, created_by, deactivated_at, deactivated_by";

export const MEMBER_COLUMNS =
  "id, team_id, email, display_name, phone, role, slug, rep_share_override_bps, active, invited_by, created_at, updated_at, deactivated_at, deactivated_by, last_sign_in_at";

export interface RateChangeRow {
  id: string;
  team_id: string;
  member_id: string | null;
  kind: "wholesale_cpm" | "rep_share";
  value: number | null;
  effective_at: string;
  changed_by: string;
  created_at: string;
}

export interface TeamActivityRow {
  id: string;
  team_id: string;
  member_id: string | null;
  actor: string;
  action: string;
  details: Record<string, unknown> | null;
  team_admin_only: boolean;
  created_at: string;
}

/** "Saga Admin", "Saga Rep", "Team Admin" with the default name. */
export function roleLabel(teamName: string, role: MemberRole): string {
  return `${teamName} ${role === "team_admin" ? "Admin" : "Rep"}`;
}

/** "Team admin" or "Rep", for tables and badges. */
export function roleName(role: MemberRole): string {
  return role === "team_admin" ? "Team admin" : "Rep";
}
