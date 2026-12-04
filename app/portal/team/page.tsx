import type { Metadata } from "next";
import Link from "next/link";
import { unstable_rethrow } from "next/navigation";
import { inviteTeamMember, renameMyTeam, setMyTeamDefaultShare } from "@/app/portal/_actions/team";
import { adminIcons } from "@/components/admin/icons";
import { Badge } from "@/components/admin/StatusBadge";
import { Field, FieldList, LoadError, PageHeader, Panel, PanelHeader } from "@/components/admin/ui";
import { InviteMemberForm, SingleFieldForm } from "@/components/teams/forms";
import { requireTeamAdmin } from "@/lib/auth/portal";
import { getTeamForTeamAdmin, listTeamMembers, type PortalMemberView, type TeamAdminTeamView } from "@/lib/portal/data";
import { formatCpm } from "@/lib/teams/rates";
import { roleName } from "@/lib/teams/types";

export const metadata: Metadata = { title: "Team" };

export default async function PortalTeamPage() {
  const session = await requireTeamAdmin();

  let team: TeamAdminTeamView;
  let members: PortalMemberView[];
  try {
    [team, members] = await Promise.all([getTeamForTeamAdmin(session), listTeamMembers(session)]);
  } catch (err) {
    unstable_rethrow(err);
    console.error("[portal] Team failed to load:", err);
    return (
      <>
        <PageHeader title="Team" />
        <LoadError what="your team" />
      </>
    );
  }

  return (
    <>
      <PageHeader title="Team" description="Your team's members and settings." />

      <div className="grid gap-5 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
        <div className="min-w-0 space-y-5">
          <Panel>
            <PanelHeader title={`Members (${members.filter((m) => m.active).length} active)`} />
            <ul className="divide-y divide-border">
              {members.map((m) => (
                <li key={m.id}>
                  <Link href={`/portal/team/${m.id}`} className="flex items-center gap-3 px-4 py-3 transition-colors hover:bg-white/[0.03]">
                    <div className="min-w-0 flex-1">
                      <p className="flex flex-wrap items-center gap-1.5 text-sm text-text">
                        <span className="truncate font-medium">{m.displayName}</span>
                        <Badge tone={m.role === "team_admin" ? "blue" : "gray"}>{roleName(m.role)}</Badge>
                        {m.id === session.memberId && <Badge tone="gray">You</Badge>}
                        {!m.active && <Badge tone="muted">Off</Badge>}
                      </p>
                      <p className="mt-0.5 truncate text-xs text-text-muted">{m.email}</p>
                    </div>
                    <span className="shrink-0 text-text-muted [&_svg]:size-4">{adminIcons.chevron}</span>
                  </Link>
                </li>
              ))}
            </ul>
          </Panel>

          <Panel>
            <PanelHeader title="Add a member" />
            <div className="px-4 py-4">
              <InviteMemberForm action={inviteTeamMember} />
              <p className="mt-3 text-xs text-text-muted">
                They get an email with how to sign in. There&apos;s no password. Reps see only their own clients and earnings.
              </p>
            </div>
          </Panel>
        </div>

        <div className="min-w-0 space-y-5">
          <Panel>
            <PanelHeader title="Team settings" />
            <div className="space-y-5 px-4 py-4">
              <SingleFieldForm action={renameMyTeam} id="team-name" name="name" label="Team name" defaultValue={team.name} maxLength={40} />
              <div id="default-share" className="scroll-mt-24">
                <SingleFieldForm
                  action={setMyTeamDefaultShare}
                  id="default-share-input"
                  name="percent"
                  label="Reps' default share"
                  defaultValue={team.defaultRepShareBps === null ? "" : String(team.defaultRepShareBps / 100)}
                  inputMode="decimal"
                  placeholder="Not set"
                  suffix="%"
                  hint="The part of the team commission each rep earns on their own clients. Takes effect now."
                />
              </div>
            </div>
            <FieldList className="border-t border-border">
              <Field label="Wholesale CPM">{formatCpm(team.wholesaleCpmCents)}</Field>
            </FieldList>
            <p className="px-4 pb-3 text-xs text-text-muted">Set by Dioshift. Reps never see it.</p>
          </Panel>
        </div>
      </div>
    </>
  );
}
