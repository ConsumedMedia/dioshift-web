import type { Metadata } from "next";
import Link from "next/link";
import { notFound, unstable_rethrow } from "next/navigation";
import { setTeamMemberActive, updateTeamMemberProfile } from "@/app/portal/_actions/team";
import { adminIcons } from "@/components/admin/icons";
import { Badge } from "@/components/admin/StatusBadge";
import { Empty, Field, FieldList, LoadError, PageHeader, Panel, PanelHeader, adminButton } from "@/components/admin/ui";
import { ConfirmActionButton, ProfileForm } from "@/components/teams/forms";
import { formatDate } from "@/lib/admin/format";
import { requireTeamAdmin } from "@/lib/auth/portal";
import { getTeamMember, type PortalMemberView } from "@/lib/portal/data";
import { roleName } from "@/lib/teams/types";

export const metadata: Metadata = { title: "Team member" };

export default async function PortalTeamMemberPage({ params }: PageProps<"/portal/team/[id]">) {
  const session = await requireTeamAdmin();
  const { id } = await params;

  let member: PortalMemberView | null;
  try {
    member = await getTeamMember(session, id);
  } catch (err) {
    unstable_rethrow(err);
    console.error("[portal] Team member failed to load:", err);
    return (
      <>
        <BackLink />
        <LoadError what="this person" />
      </>
    );
  }
  // Not in this team (or not a real id): the same 404 either way.
  if (!member) notFound();

  const isSelf = member.id === session.memberId;
  const isRep = member.role === "rep";

  return (
    <>
      <BackLink />
      <PageHeader
        title={member.displayName}
        description={
          <span className="inline-flex flex-wrap items-center gap-1.5">
            <Badge tone={isRep ? "gray" : "blue"}>{roleName(member.role)}</Badge>
            {member.active ? <Badge tone="green">Active</Badge> : <Badge tone="muted">Off</Badge>}
          </span>
        }
      />

      <div className="grid gap-5 lg:grid-cols-2">
        <Panel className="self-start">
          <PanelHeader title="Details" />
          <FieldList>
            <Field label="Email">{member.email}</Field>
            <Field label="Phone">{member.phone ?? <Empty />}</Field>
            <Field label="Added">{formatDate(member.createdAt)}</Field>
            <Field label="Last signed in">{member.lastSignInAt ? formatDate(member.lastSignInAt) : <Empty>Not yet</Empty>}</Field>
          </FieldList>
        </Panel>

        {isSelf ? (
          <Panel className="self-start px-4 py-4">
            <p className="text-sm text-text-dim">This is you.</p>
            <Link href="/portal/account" className={adminButton("secondary", "mt-3")}>
              Edit your details
            </Link>
          </Panel>
        ) : isRep ? (
          <Panel className="self-start">
            <PanelHeader title="Manage" />
            <div className="space-y-5 px-4 py-4">
              <ProfileForm
                action={updateTeamMemberProfile}
                hidden={{ memberId: member.id }}
                idPrefix="member"
                name={member.displayName}
                phone={member.phone}
              />
              <div className="border-t border-border pt-4">
                {member.active ? (
                  <ConfirmActionButton
                    action={setTeamMemberActive}
                    hidden={{ memberId: member.id, active: "false" }}
                    label="Turn off"
                    confirmText={`Turn off ${member.displayName}? They lose access on their next click.`}
                    confirmLabel="Yes, turn off"
                    danger
                  />
                ) : (
                  <ConfirmActionButton
                    action={setTeamMemberActive}
                    hidden={{ memberId: member.id, active: "true" }}
                    label="Turn back on"
                    confirmText={`Let ${member.displayName} sign in again?`}
                    confirmLabel="Yes, turn on"
                  />
                )}
              </div>
            </div>
          </Panel>
        ) : (
          <Panel className="self-start px-4 py-4">
            <p className="text-sm text-text-dim">
              Only Dioshift can change, demote or turn off a team admin. Contact Dioshift if something needs to change.
            </p>
          </Panel>
        )}
      </div>
    </>
  );
}

function BackLink() {
  return (
    <Link href="/portal/team" className="mb-3 inline-flex items-center gap-1 text-sm text-text-dim hover:text-text [&_svg]:size-4">
      {adminIcons.back}
      Team
    </Link>
  );
}
