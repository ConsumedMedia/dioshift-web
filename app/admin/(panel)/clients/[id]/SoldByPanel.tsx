import { Empty, Field, FieldList, Panel, PanelHeader } from "@/components/admin/ui";
import type { SignupAssignment } from "@/lib/admin/data";
import { formatDate, formatDateTime } from "@/lib/admin/format";
import { memberName, soldByOf, type OwnerDirectory } from "@/lib/admin/sold-by";
import type { SignupRow } from "@/lib/signups";
import { ATTRIBUTION_SOURCE_LABELS, TERMS_VIA_LABELS } from "@/lib/teams/names";

/*
 * "Sold by" on /admin/clients/[id] (plan 6.3), read only in stage 2: the
 * team and rep, how the client came in, who owned them when, and the Terms
 * record. Reassigning comes in stage 3.
 */

const REASONS: Record<SignupAssignment["reason"], string> = {
  signup: "Signed up",
  reassigned: "Reassigned",
  rep_deactivated: "Rep turned off",
  team_deactivated: "Team turned off",
};

export function SoldByPanel({
  row,
  directory,
  assignments,
  className,
}: {
  row: SignupRow;
  /** Null when the names couldn't be loaded. */
  directory: OwnerDirectory | null;
  /** Null when the history couldn't be loaded. */
  assignments: SignupAssignment[] | null;
  className?: string;
}) {
  const teamName = row.team_id ? (directory?.teams.get(row.team_id)?.name ?? "Unknown team") : null;
  const repName = directory ? memberName(row.rep_id, directory) : null;
  const linkOwner = directory ? memberName(row.attributed_member_id, directory) : null;
  const source = ATTRIBUTION_SOURCE_LABELS[row.attribution_source] ?? row.attribution_source;

  return (
    <Panel className={className}>
      <PanelHeader title="Sold by" />
      <FieldList className="border-b border-border">
        <Field label="Team">{teamName ?? "House"}</Field>
        <Field label="Rep">{row.rep_id ? (repName ?? "Unknown rep") : <Empty>{row.team_id ? "No rep" : "None"}</Empty>}</Field>
        <Field label="Came in by">
          {source}
          {linkOwner && row.attribution_source !== "house" && <span className="block text-xs text-text-muted">{linkOwner}&apos;s link</span>}
        </Field>
      </FieldList>

      <div className="border-b border-border px-4 py-3">
        <p className="mb-2 text-xs font-medium text-text-muted">Who owned this client</p>
        {assignments === null ? (
          <p className="text-sm text-danger">Couldn&apos;t load the ownership history.</p>
        ) : assignments.length === 0 ? (
          <p className="text-sm text-text-dim">House since signing up {formatDate(row.created_at)}.</p>
        ) : (
          <ol className="space-y-1.5 text-sm">
            {assignments.map((a) => (
              <li key={a.id} className="text-text">
                {directory ? soldByOf(a, directory) : a.team_id ? "Team" : "House"}
                <span className="block text-xs text-text-muted">
                  {formatDate(a.started_at)} to {a.ended_at ? formatDate(a.ended_at) : "now"} · {REASONS[a.reason] ?? a.reason}
                </span>
              </li>
            ))}
            {!row.team_id && assignments.at(-1)?.ended_at && (
              <li className="text-text">
                House
                <span className="block text-xs text-text-muted">{formatDate(assignments.at(-1)!.ended_at)} to now</span>
              </li>
            )}
          </ol>
        )}
      </div>

      <FieldList>
        <Field label="Terms accepted">{formatDateTime(row.terms_accepted_at)}</Field>
        <Field label="Version">{row.terms_version ?? <Empty>Not recorded</Empty>}</Field>
        <Field label="Accepted by">
          {row.terms_accepted_via ? (TERMS_VIA_LABELS[row.terms_accepted_via] ?? row.terms_accepted_via) : <Empty>Not recorded</Empty>}
        </Field>
        <Field label="Typed name">{row.terms_accepted_name ?? <Empty>Not recorded</Empty>}</Field>
        <Field label="IP address">{row.terms_accepted_ip ?? <Empty>Not recorded</Empty>}</Field>
        <Field label="Browser">
          {row.terms_accepted_user_agent ? (
            <span className="break-words text-xs [overflow-wrap:anywhere]">{row.terms_accepted_user_agent}</span>
          ) : (
            <Empty>Not recorded</Empty>
          )}
        </Field>
      </FieldList>
    </Panel>
  );
}
