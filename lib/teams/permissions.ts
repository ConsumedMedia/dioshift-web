import type { MemberRole } from "@/lib/teams/types";

/*
 * Who may do what with teams, members and rates: the stage 1 rows of the
 * permissions matrix (plan section 2.1). Pure, so it is unit tested row by
 * row. Every write checks can() with a target loaded from the database (never
 * from the browser), and portal writes also put the team scope in the query.
 */

export interface AdminActor {
  kind: "admin";
  email: string;
}

export interface MemberActor {
  kind: "member";
  memberId: string;
  teamId: string;
  role: MemberRole;
  email: string;
  displayName: string;
}

export type Actor = AdminActor | MemberActor;

export type TeamAction =
  // Teams
  | "team.list"
  | "team.create"
  | "team.view"
  | "team.rename"
  | "team.deactivate"
  | "team.reactivate"
  | "team.setPaymentContact"
  | "team.viewActivity"
  // Members
  | "member.list"
  | "member.view"
  | "member.invite"
  | "member.editProfile"
  | "member.changeEmail"
  | "member.changeSlug"
  | "member.promote"
  | "member.demote"
  | "member.deactivate"
  | "member.reactivate"
  // Rates
  | "rate.viewWholesale"
  | "rate.setWholesale"
  | "rate.setDefaultShare"
  | "rate.setOverride"
  | "rate.viewShares";

export interface PermissionTarget {
  /** The team acted on, or the team of the member acted on. */
  teamId?: string;
  /** The member acted on. */
  memberId?: string;
  /** The role of the member acted on, or the role being invited. */
  role?: MemberRole;
}

/** Actions only Dioshift admins can take, whatever the target. */
const ADMIN_ONLY: ReadonlySet<TeamAction> = new Set<TeamAction>([
  "team.list",
  "team.create",
  "team.deactivate",
  "team.reactivate",
  "team.setPaymentContact",
  "member.changeEmail",
  "member.changeSlug",
  "member.promote",
  "member.demote",
  "rate.setWholesale",
]);

/** Team admin, own team only. */
const TEAM_ADMIN_OWN_TEAM: ReadonlySet<TeamAction> = new Set<TeamAction>([
  "team.rename",
  "team.viewActivity",
  "member.list",
  "member.invite",
  "rate.viewWholesale",
  "rate.setDefaultShare",
  "rate.setOverride",
  "rate.viewShares",
]);

export function can(actor: Actor, action: TeamAction, target: PermissionTarget = {}): boolean {
  if (actor.kind === "admin") return true;
  if (ADMIN_ONLY.has(action)) return false;

  const sameTeam = target.teamId !== undefined && target.teamId === actor.teamId;
  if (!sameTeam) return false;

  const isTeamAdmin = actor.role === "team_admin";
  const isSelf = target.memberId !== undefined && target.memberId === actor.memberId;

  if (TEAM_ADMIN_OWN_TEAM.has(action)) {
    if (action === "member.invite") return isTeamAdmin && (target.role === "rep" || target.role === "team_admin");
    return isTeamAdmin;
  }

  switch (action) {
    case "team.view":
      // Reps see their own team's name only; what they see is limited by the data layer.
      return true;
    case "member.view":
      return isSelf || (isTeamAdmin && target.memberId !== undefined);
    case "member.editProfile":
      // Everyone edits themselves. Team admins also edit their team's reps, never another team admin.
      return isSelf || (isTeamAdmin && target.role === "rep");
    case "member.deactivate":
    case "member.reactivate":
      // Team admins: their team's reps only. Team admins are deactivated by Dioshift.
      return isTeamAdmin && target.role === "rep" && !isSelf;
    default:
      return false;
  }
}
