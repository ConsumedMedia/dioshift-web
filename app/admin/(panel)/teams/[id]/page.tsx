import type { Metadata } from "next";
import Link from "next/link";
import { notFound, unstable_rethrow } from "next/navigation";
import {
  changeMemberEmailAction,
  changeMemberSlugAction,
  deactivateTeamAction,
  inviteMemberAction,
  reactivateTeamAction,
  renameTeamAction,
  setDefaultShareAction,
  setMemberActiveAction,
  setMemberRoleAction,
  setPaymentContactAction,
  updateMemberProfileAction,
} from "@/app/admin/_actions/teams";
import { adminIcons } from "@/components/admin/icons";
import { Badge } from "@/components/admin/StatusBadge";
import { Alert, Empty, EmptyState, Field, FieldList, LoadError, PageHeader, Panel, PanelHeader } from "@/components/admin/ui";
import { ConfirmActionButton, DeactivateTeamForm, InviteMemberForm, ProfileForm, SingleFieldForm } from "@/components/teams/forms";
import { requireAdmin } from "@/lib/admin/auth";
import { formatDate, formatDateTime } from "@/lib/admin/format";
import { describeTeamActivity } from "@/lib/teams/activity";
import { getTeam, listActiveTeams, listMembers, listRateChanges, listTeamActivity } from "@/lib/teams/data";
import { formatBps, formatCpm } from "@/lib/teams/rates";
import { roleName, type MemberRow, type RateChangeRow, type TeamActivityRow, type TeamRow } from "@/lib/teams/types";

export const metadata: Metadata = { title: "Team" };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export default async function TeamPage({ params }: PageProps<"/admin/teams/[id]">) {
  await requireAdmin();
  const { id } = await params;
  if (!UUID.test(id)) notFound();

  let team: TeamRow | null;
  let members: MemberRow[];
  let rates: RateChangeRow[];
  let activity: TeamActivityRow[];
  let otherTeams: { id: string; name: string }[];
  try {
    team = await getTeam(id);
    if (!team) notFound();
    [members, rates, activity, otherTeams] = await Promise.all([
      listMembers(id),
      listRateChanges(id),
      listTeamActivity(id, { includeTeamAdminOnly: true }),
      listActiveTeams(id),
    ]);
  } catch (err) {
    unstable_rethrow(err);
    console.error("[admin] Team failed to load:", err);
    return (
      <>
        <BackLink />
        <LoadError what="this team" />
      </>
    );
  }

  const names = new Map(members.map((m) => [m.id, m.display_name]));
  const memberName = (memberId: string | null) => (memberId ? (names.get(memberId) ?? "A former member") : "The team");
  const activeAdmins = members.filter((m) => m.active && m.role === "team_admin");
  const teamRates = rates.filter((r) => r.member_id === null);

  return (
    <>
      <BackLink />
      <PageHeader
        title={team.name}
        description={
          <span className="inline-flex flex-wrap items-center gap-1.5">
            {team.active ? <Badge tone="green">Active</Badge> : <Badge tone="muted">Off</Badge>}
            <span>
              Created {formatDate(team.created_at)} by {team.created_by}
            </span>
          </span>
        }
      />

      <div className="space-y-3">
        {!team.active && (
          <Alert tone="amber" title="This team is turned off">
            Its members can&apos;t sign in. Turned off {formatDateTime(team.deactivated_at)}
            {team.deactivated_by ? ` by ${team.deactivated_by}` : ""}.
          </Alert>
        )}
        {team.active && activeAdmins.length === 0 && (
          <Alert tone="amber" title="This team has no active team admin">
            Add or promote one so someone can manage the team.
          </Alert>
        )}
      </div>

      <div className="mt-5 grid gap-5 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
        <div className="min-w-0 space-y-5">
          <Panel>
            <PanelHeader title={`Members (${members.filter((m) => m.active).length} active)`} />
            {members.length === 0 ? (
              <EmptyState title="No members" />
            ) : (
              <ul className="divide-y divide-border">
                {members.map((m) => (
                  <MemberItem key={m.id} member={m} isLastAdmin={m.role === "team_admin" && m.active && activeAdmins.length === 1} />
                ))}
              </ul>
            )}
          </Panel>

          <Panel>
            <PanelHeader title="History" />
            {activity.length === 0 ? (
              <EmptyState title="Nothing yet" />
            ) : (
              <ul className="divide-y divide-border">
                {activity.map((a) => (
                  <li key={a.id} className="px-4 py-2.5">
                    <p className="text-sm text-text">{describeTeamActivity(a, memberName)}</p>
                    <p className="mt-0.5 text-xs text-text-muted">
                      {formatDateTime(a.created_at)} · {a.actor}
                    </p>
                  </li>
                ))}
              </ul>
            )}
          </Panel>
        </div>

        <div className="min-w-0 space-y-5">
          <Panel>
            <PanelHeader title="Team" />
            <div className="space-y-5 px-4 py-4">
              <SingleFieldForm
                action={renameTeamAction}
                hidden={{ teamId: team.id }}
                id="team-name"
                name="name"
                label="Team name"
                defaultValue={team.name}
                maxLength={40}
              />
              <SingleFieldForm
                action={setDefaultShareAction}
                hidden={{ teamId: team.id }}
                id="default-share"
                name="percent"
                label="Default rep share"
                defaultValue={team.default_rep_share_bps === null ? "" : String(team.default_rep_share_bps / 100)}
                inputMode="decimal"
                placeholder="Not set"
                suffix="%"
                hint="Each rep's part of the team commission. Usually set by the team admin. Takes effect now."
              />
              <SingleFieldForm
                action={setPaymentContactAction}
                hidden={{ teamId: team.id }}
                id="payment-contact"
                name="email"
                label="Payment contact email"
                type="email"
                inputMode="email"
                defaultValue={team.payment_contact_email ?? ""}
                placeholder="Optional"
                required={false}
                hint="Gets the team's monthly statement. Any email. Leave blank to use the team's admins."
              />
            </div>
          </Panel>

          <Panel>
            <PanelHeader title="Wholesale CPM" />
            <FieldList>
              <Field label="Current">{formatCpm(team.wholesale_cpm_cents)}</Field>
            </FieldList>
            <RateHistory rates={teamRates} />
          </Panel>

          {team.active && (
            <Panel>
              <PanelHeader title="Add a member" />
              <div className="px-4 py-4">
                <InviteMemberForm action={inviteMemberAction} hidden={{ teamId: team.id }} />
              </div>
            </Panel>
          )}

          <Panel>
            <PanelHeader title={team.active ? "Turn off team" : "Turn team back on"} />
            <div className="px-4 py-4">
              {team.active ? (
                <DeactivateTeamForm action={deactivateTeamAction} teamId={team.id} teamName={team.name} otherTeams={otherTeams} />
              ) : (
                <ConfirmActionButton
                  action={reactivateTeamAction}
                  hidden={{ teamId: team.id }}
                  label="Turn team back on"
                  confirmText="Turn this team back on? Members turned off along with the team get access again. Clients stay where they are."
                  confirmLabel="Yes, turn it on"
                />
              )}
            </div>
          </Panel>
        </div>
      </div>
    </>
  );
}

function BackLink() {
  return (
    <Link href="/admin/teams" className="mb-3 inline-flex items-center gap-1 text-sm text-text-dim hover:text-text [&_svg]:size-4">
      {adminIcons.back}
      Teams
    </Link>
  );
}

function RateHistory({ rates }: { rates: RateChangeRow[] }) {
  if (rates.length === 0) return null;
  return (
    <div className="border-t border-border px-4 py-3">
      <p className="text-xs font-medium uppercase tracking-wider text-text-muted">Rate history</p>
      <ul className="mt-2 space-y-1.5">
        {[...rates].reverse().map((r) => (
          <li key={r.id} className="text-sm text-text">
            {r.kind === "wholesale_cpm" ? `Wholesale ${r.value === null ? "?" : formatCpm(r.value)}` : `Default share ${r.value === null ? "?" : formatBps(r.value)}`}
            <span className="text-text-muted">
              {" "}
              from {formatDateTime(r.effective_at)} · {r.changed_by}
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}

function MemberItem({ member: m, isLastAdmin }: { member: MemberRow; isLastAdmin: boolean }) {
  return (
    <li className="px-4 py-3">
      <details className="group">
        <summary className="flex cursor-pointer list-none items-center gap-3 [&::-webkit-details-marker]:hidden">
          <div className="min-w-0 flex-1">
            <p className="flex flex-wrap items-center gap-1.5 text-sm text-text">
              <span className="truncate font-medium">{m.display_name}</span>
              <Badge tone={m.role === "team_admin" ? "blue" : "gray"}>{roleName(m.role)}</Badge>
              {!m.active && <Badge tone="muted">Off</Badge>}
            </p>
            <p className="mt-0.5 truncate text-xs text-text-muted">
              {m.email} · /r/{m.slug} · {m.last_sign_in_at ? `Last signed in ${formatDate(m.last_sign_in_at)}` : "Hasn't signed in yet"}
            </p>
          </div>
          <span className="shrink-0 text-xs text-text-dim group-open:hidden">Manage</span>
          <span className="shrink-0 text-text-muted transition-transform group-open:rotate-180 [&_svg]:size-4">{adminIcons.expand}</span>
        </summary>

        <div className="mt-3 space-y-4 rounded-lg border border-border bg-bg/30 p-3">
          <FieldList className="-mx-3 -mt-3 border-b border-border">
            <Field label="Phone">{m.phone ?? <Empty />}</Field>
            <Field label="Added">
              {formatDate(m.created_at)} by {m.invited_by}
            </Field>
            {!m.active && (
              <Field label="Turned off">
                {formatDateTime(m.deactivated_at)}
                {m.deactivated_by ? ` by ${m.deactivated_by}` : ""}
              </Field>
            )}
          </FieldList>

          <ProfileForm action={updateMemberProfileAction} hidden={{ memberId: m.id }} idPrefix={`m-${m.id}`} name={m.display_name} phone={m.phone} />

          <SingleFieldForm
            action={changeMemberEmailAction}
            hidden={{ memberId: m.id }}
            id={`m-${m.id}-email`}
            name="email"
            label="Email"
            type="email"
            inputMode="email"
            defaultValue={m.email}
            hint="They sign in with this address. Changing it signs them out."
          />

          <SingleFieldForm
            action={changeMemberSlugAction}
            hidden={{ memberId: m.id }}
            id={`m-${m.id}-slug`}
            name="slug"
            label="Link name"
            defaultValue={m.slug}
            maxLength={40}
            hint="Their rep link is dioshift.com/r/ followed by this. The old one keeps working."
          />

          <div className="flex flex-wrap gap-3">
            {m.role === "rep" ? (
              <ConfirmActionButton
                action={setMemberRoleAction}
                hidden={{ memberId: m.id, role: "team_admin" }}
                label="Make team admin"
                confirmText={`Make ${m.display_name} a team admin? They can manage the team's reps and rates.`}
                confirmLabel="Yes, make team admin"
              />
            ) : (
              <ConfirmActionButton
                action={setMemberRoleAction}
                hidden={{ memberId: m.id, role: "rep" }}
                label="Make rep"
                confirmText={`Make ${m.display_name} a rep?${isLastAdmin ? " They are the team's only active team admin." : ""}`}
                confirmLabel="Yes, make rep"
              />
            )}
            {m.active ? (
              <ConfirmActionButton
                action={setMemberActiveAction}
                hidden={{ memberId: m.id, active: "false" }}
                label="Turn off"
                confirmText={`Turn off ${m.display_name}? They lose access on their next click.${isLastAdmin ? " They are the team's only active team admin." : ""}`}
                confirmLabel="Yes, turn off"
                danger
              />
            ) : (
              <ConfirmActionButton
                action={setMemberActiveAction}
                hidden={{ memberId: m.id, active: "true" }}
                label="Turn back on"
                confirmText={`Let ${m.display_name} sign in again?`}
                confirmLabel="Yes, turn on"
              />
            )}
          </div>
        </div>
      </details>
    </li>
  );
}
