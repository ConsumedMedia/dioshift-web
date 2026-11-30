"use client";

import { useActionState, useState } from "react";
import { editLaunchDate, markLive, setCampaignStatus, type ClientActionState } from "@/app/admin/_actions/clients";
import { ActionMessage } from "@/components/admin/ActionMessage";
import { adminButton, inputClass, selectClass } from "@/components/admin/ui";
import { BILLING_NOT_ACTIVE, CAMPAIGN, CAMPAIGN_STATUSES } from "@/lib/admin/status";
import type { CampaignStatus } from "@/lib/signups";

const IDLE: ClientActionState = { status: "idle" };

/**
 * Campaign status, Mark as live and the launch date. Forms reset to the saved
 * values after every action (React resets the form once the refreshed page
 * arrives), so what's shown is always what's stored.
 */
export function CampaignActions({
  id,
  campaign,
  billingActive,
  launchedYmd,
  launchedLabel,
  today,
}: {
  id: string;
  campaign: CampaignStatus;
  billingActive: boolean;
  /** Launch date in New York (YYYY-MM-DD), or null if never launched. */
  launchedYmd: string | null;
  launchedLabel: string | null;
  /** Today in New York (YYYY-MM-DD): the latest date the pickers allow. */
  today: string;
}) {
  const [statusState, statusAction, statusPending] = useActionState(setCampaignStatus, IDLE);
  const [liveState, liveAction, livePending] = useActionState(markLive, IDLE);

  return (
    <div className="space-y-4 px-4 py-4">
      <form action={statusAction} className="space-y-1.5">
        <input type="hidden" name="id" value={id} />
        <label htmlFor="campaign-status" className="block text-sm font-medium text-text">
          Change status
        </label>
        <div className="flex gap-2">
          <select
            id="campaign-status"
            name="status"
            defaultValue={campaign}
            // Remount when the saved status changes so the select shows it.
            key={campaign}
            className={`${selectClass} min-w-0 flex-1`}
          >
            {CAMPAIGN_STATUSES.map((key) => (
              <option key={key} value={key}>
                {CAMPAIGN[key].label}
              </option>
            ))}
          </select>
          <button type="submit" disabled={statusPending} className={adminButton("secondary", "shrink-0")}>
            {statusPending ? "Saving..." : "Save"}
          </button>
        </div>
        <ActionMessage state={statusState} />
        {!billingActive && statusState.status === "idle" && (
          <p className="text-xs text-text-muted">Ready and Live need active billing. The client pays first.</p>
        )}
      </form>

      {campaign !== "live" && (
        <div className="border-t border-border pt-4">
          {billingActive ? (
            <form action={liveAction} className="space-y-1.5">
              <input type="hidden" name="id" value={id} />
              {launchedYmd ? (
                <p className="text-sm text-text-dim">Keeps the original launch date, {launchedLabel}.</p>
              ) : (
                <>
                  <label htmlFor="launch-date" className="block text-sm font-medium text-text">
                    Launch date
                  </label>
                  <p className="text-xs text-text-muted">Today, or an earlier date if it went live before this was tracked.</p>
                </>
              )}
              <div className="flex flex-wrap gap-2">
                {!launchedYmd && (
                  <input
                    id="launch-date"
                    type="date"
                    name="date"
                    defaultValue={today}
                    max={today}
                    required
                    className={`${inputClass} w-auto min-w-0 flex-1 sm:max-w-48`}
                  />
                )}
                <button type="submit" disabled={livePending} className={adminButton("primary", "shrink-0")}>
                  {livePending ? "Saving..." : "Mark as live"}
                </button>
              </div>
              {liveState.status === "error" && <ActionMessage state={liveState} />}
            </form>
          ) : (
            <p className="text-sm text-text-dim">{BILLING_NOT_ACTIVE} Mark as live appears once billing is active.</p>
          )}
        </div>
      )}

      {/* Outside the form above, which goes away once the campaign is live. */}
      {liveState.status === "ok" && <ActionMessage state={liveState} />}

      {launchedYmd && <EditLaunchDate id={id} launchedYmd={launchedYmd} today={today} />}
    </div>
  );
}

function EditLaunchDate({ id, launchedYmd, today }: { id: string; launchedYmd: string; today: string }) {
  const [editing, setEditing] = useState(false);
  const [state, action, pending] = useActionState(editLaunchDate, IDLE);

  if (!editing) {
    return (
      <div className="border-t border-border pt-3">
        <button type="button" onClick={() => setEditing(true)} className="text-sm text-accent-soft hover:text-accent">
          Edit launch date
        </button>
        <ActionMessage state={state} className="mt-1" />
      </div>
    );
  }

  return (
    <form action={action} className="space-y-1.5 border-t border-border pt-4">
      <input type="hidden" name="id" value={id} />
      <label htmlFor="edit-launch-date" className="block text-sm font-medium text-text">
        Launch date
      </label>
      <div className="flex flex-wrap gap-2">
        <input
          id="edit-launch-date"
          type="date"
          name="date"
          key={launchedYmd}
          defaultValue={launchedYmd}
          max={today}
          required
          className={`${inputClass} w-auto min-w-0 flex-1 sm:max-w-48`}
        />
        <button type="submit" disabled={pending} className={adminButton("secondary", "shrink-0")}>
          {pending ? "Saving..." : "Save date"}
        </button>
        <button type="button" onClick={() => setEditing(false)} disabled={pending} className={adminButton("ghost", "shrink-0")}>
          Done
        </button>
      </div>
      <ActionMessage state={state} />
    </form>
  );
}
