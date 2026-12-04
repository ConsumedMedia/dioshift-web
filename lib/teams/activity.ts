import { formatBps, formatCpm } from "@/lib/teams/rates";
import { roleName, type MemberRole, type TeamActivityRow } from "@/lib/teams/types";

/*
 * Team history lines (public.reseller_activity) as plain sentences.
 * Shown on /admin/teams/[id]. Rate changes (team_admin_only) never reach a rep.
 */

const str = (v: unknown): string | null => (typeof v === "string" && v ? v : null);
const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);

/** One history line. `memberName` resolves the member the row is about. */
export function describeTeamActivity(row: TeamActivityRow, memberName: (id: string | null) => string): string {
  const d = row.details ?? {};
  const who = memberName(row.member_id);
  switch (row.action) {
    case "team_created":
      return `Team created as ${str(d.name) ?? "Team"}`;
    case "team_renamed":
      return `Renamed from ${str(d.from) ?? "?"} to ${str(d.to) ?? "?"}`;
    case "member_added": {
      const role = str(d.role);
      return `${str(d.name) ?? who} added as ${role ? roleName(role as MemberRole).toLowerCase() : "a member"}`;
    }
    case "member_updated":
      return `${who}'s details updated`;
    case "member_deactivated":
      return `${who} turned off`;
    case "member_reactivated":
      return `${who} turned back on`;
    case "member_role_changed":
      return str(d.to) === "team_admin" ? `${who} made a team admin` : `${who} made a rep`;
    case "member_email_changed":
      return `${who}'s email changed from ${str(d.from) ?? "?"} to ${str(d.to) ?? "?"}`;
    case "member_slug_changed":
      return `${who}'s link name changed from ${str(d.from) ?? "?"} to ${str(d.to) ?? "?"}`;
    case "payment_contact_changed":
      return str(d.to) ? `Payment contact set to ${str(d.to)}` : "Payment contact cleared";
    case "team_deactivated":
      return `Team turned off. ${num(d.clients_moved) ?? 0} clients moved.`;
    case "team_reactivated":
      return "Team turned back on";
    case "rate_changed": {
      const value = num(d.value);
      if (str(d.kind) === "wholesale_cpm") return `Wholesale CPM set to ${value === null ? "?" : formatCpm(value)}`;
      if (row.member_id) return value === null ? `${who}'s share override removed` : `${who}'s share set to ${formatBps(value)}`;
      return `Default rep share set to ${value === null ? "?" : formatBps(value)}`;
    }
    default:
      return row.action.replace(/_/g, " ");
  }
}
