import type { Metadata } from "next";
import Link from "next/link";
import { unstable_rethrow } from "next/navigation";
import { adminIcons } from "@/components/admin/icons";
import { Badge } from "@/components/admin/StatusBadge";
import { EmptyState, LoadError, PageHeader, Panel, adminButton } from "@/components/admin/ui";
import { requireAdmin } from "@/lib/admin/auth";
import { formatDate } from "@/lib/admin/format";
import { listTeams, type TeamListEntry } from "@/lib/teams/data";
import { formatBps, formatCpm } from "@/lib/teams/rates";

export const metadata: Metadata = { title: "Teams" };

export default async function TeamsPage() {
  await requireAdmin();

  let teams: TeamListEntry[];
  try {
    teams = await listTeams();
  } catch (err) {
    unstable_rethrow(err);
    console.error("[admin] Teams failed to load:", err);
    return (
      <>
        <PageHeader title="Teams" />
        <LoadError what="teams" />
      </>
    );
  }

  const newTeam = (
    <Link href="/admin/teams/new" className={adminButton("primary")}>
      New team
    </Link>
  );

  return (
    <>
      <PageHeader title="Teams" description="Stations and agencies that sell Dioshift through their own reps." actions={newTeam} />

      <Panel>
        {teams.length === 0 ? (
          <EmptyState title="No teams yet">Create a team to invite its first team admin.</EmptyState>
        ) : (
          <ul className="divide-y divide-border">
            {teams.map(({ team, activeMembers, activeTeamAdmins }) => (
              <li key={team.id}>
                <Link href={`/admin/teams/${team.id}`} className="flex items-center gap-3 px-4 py-3 transition-colors hover:bg-white/[0.03]">
                  <div className="min-w-0 flex-1">
                    <p className="flex flex-wrap items-center gap-1.5 text-sm font-medium text-text">
                      <span className="truncate">{team.name}</span>
                      {!team.active && <Badge tone="muted">Off</Badge>}
                      {team.active && team.default_rep_share_bps === null && <Badge tone="amber">No default share</Badge>}
                    </p>
                    <p className="mt-0.5 text-xs text-text-muted">
                      {activeMembers} active {activeMembers === 1 ? "member" : "members"} ({activeTeamAdmins}{" "}
                      {activeTeamAdmins === 1 ? "team admin" : "team admins"}) · Wholesale {formatCpm(team.wholesale_cpm_cents)}
                      {team.default_rep_share_bps !== null && ` · Default share ${formatBps(team.default_rep_share_bps)}`} · Created{" "}
                      {formatDate(team.created_at)}
                    </p>
                  </div>
                  <span className="shrink-0 text-text-muted [&_svg]:size-4">{adminIcons.chevron}</span>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </Panel>
    </>
  );
}
