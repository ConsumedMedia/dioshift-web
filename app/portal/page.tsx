import type { Metadata } from "next";
import Link from "next/link";
import { unstable_rethrow } from "next/navigation";
import { EmptyState, LoadError, PageHeader, Panel, PanelHeader, adminButton } from "@/components/admin/ui";
import { requirePortal } from "@/lib/auth/portal";
import { countActiveMembers } from "@/lib/portal/data";
import { DEFAULT_TEAM_NAME } from "@/lib/teams/types";

export const metadata: Metadata = { title: "Overview" };

export default async function PortalOverviewPage() {
  const session = await requirePortal();
  const firstName = session.displayName.split(/\s+/)[0] || session.displayName;
  const isTeamAdmin = session.role === "team_admin";
  const teamLabel = session.teamName === DEFAULT_TEAM_NAME ? "your team" : session.teamName;

  let counts: { teamAdmins: number; reps: number } | null = null;
  if (isTeamAdmin) {
    try {
      counts = await countActiveMembers(session);
    } catch (err) {
      unstable_rethrow(err);
      console.error("[portal] Overview failed to load:", err);
      return (
        <>
          <PageHeader title={`Hi, ${firstName}`} />
          <LoadError what="the overview" />
        </>
      );
    }
  }

  return (
    <>
      <PageHeader
        title={`Hi, ${firstName}`}
        description={isTeamAdmin ? `You manage ${teamLabel} on Dioshift.` : `You sell Dioshift with ${teamLabel}.`}
      />

      <div className="grid gap-5 lg:grid-cols-2">
        <Panel>
          <PanelHeader title={isTeamAdmin ? "Your team's clients" : "Your clients"} />
          <EmptyState title="No clients yet">
            {isTeamAdmin
              ? "Clients your team signs up will show here, with what they pay each month."
              : "Clients you sign up will show here, with what they pay each month."}
          </EmptyState>
        </Panel>

        {isTeamAdmin && counts ? (
          <Panel>
            <PanelHeader title="Your team" />
            <div className="px-4 py-4">
              <p className="text-sm text-text">
                {counts.teamAdmins} {counts.teamAdmins === 1 ? "team admin" : "team admins"} and {counts.reps}{" "}
                {counts.reps === 1 ? "rep" : "reps"}.
              </p>
              <Link href="/portal/team" className={adminButton("secondary", "mt-3")}>
                Manage your team
              </Link>
            </div>
          </Panel>
        ) : (
          <Panel>
            <PanelHeader title="Your earnings" />
            <EmptyState title="Nothing yet">Your earnings show here once your clients pay.</EmptyState>
          </Panel>
        )}
      </div>
    </>
  );
}
