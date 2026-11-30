"use client";

import { useActionState, useRef, useState, useTransition } from "react";
import {
  previewCancellation,
  scheduleCancellation,
  undoCancellation,
  type CancellationPreview,
  type ClientActionState,
} from "@/app/admin/_actions/clients";
import { ActionMessage } from "@/components/admin/ActionMessage";
import { adminButton, inputClass } from "@/components/admin/ui";

const IDLE: ClientActionState = { status: "idle" };

type Action = (prev: ClientActionState, formData: FormData) => Promise<ClientActionState>;

/**
 * Adds the Stripe idempotency nonce to the form. One nonce per attempt: a
 * double click reuses it (Stripe applies the change once), and a retry after
 * an error gets a new one. Made on submit, never during render.
 */
function useNonceAction(serverAction: Action, onSuccess: (state: ClientActionState) => void) {
  const nonce = useRef<string | null>(null);
  const [state, action, pending] = useActionState<ClientActionState, FormData>(async (prev, formData) => {
    nonce.current ??= crypto.randomUUID();
    formData.set("nonce", nonce.current);
    const result = await serverAction(prev, formData);
    if (result.status === "error") {
      nonce.current = null;
      return result;
    }
    // Success swaps Schedule for Undo (or back), so the parent shows the message.
    onSuccess(result);
    return IDLE;
  }, IDLE);
  return { state, action, pending, resetNonce: () => (nonce.current = null) };
}

/**
 * Schedule or undo a cancellation at the end of the billing period. The
 * confirm step reads the period end live from Stripe before anything changes.
 */
export function CancellationActions({
  id,
  scheduledLabel,
  today,
}: {
  id: string;
  /** The scheduled end date, when a cancellation is scheduled. */
  scheduledLabel: string | null;
  today: string;
}) {
  const [done, setDone] = useState<ClientActionState>(IDLE);
  return (
    <div className="space-y-2">
      {scheduledLabel ? (
        <UndoCancellation id={id} scheduledLabel={scheduledLabel} onSuccess={setDone} />
      ) : (
        <ScheduleCancellation id={id} today={today} onSuccess={setDone} />
      )}
      <ActionMessage state={done} />
    </div>
  );
}

type OnSuccess = (state: ClientActionState) => void;

function ScheduleCancellation({ id, today, onSuccess }: { id: string; today: string; onSuccess: OnSuccess }) {
  const [preview, setPreview] = useState<CancellationPreview | null>(null);
  const [loading, startLoading] = useTransition();
  const { state, action, pending, resetNonce } = useNonceAction(scheduleCancellation, onSuccess);

  const open = () => {
    resetNonce();
    onSuccess(IDLE);
    startLoading(async () => setPreview(await previewCancellation(id)));
  };

  if (!preview || !preview.ok) {
    return (
      <div className="space-y-2">
        <button type="button" onClick={open} disabled={loading} className={adminButton("danger")}>
          {loading ? "Checking Stripe..." : "Schedule cancellation"}
        </button>
        {preview && !preview.ok && (
          <p role="alert" className="text-sm text-danger">
            {preview.error}
          </p>
        )}
        <ActionMessage state={state} />
      </div>
    );
  }

  return (
    <form action={action} className="space-y-3 rounded-lg border border-danger/30 bg-danger/[0.05] p-3">
      <input type="hidden" name="id" value={id} />
      <p className="text-sm text-text">
        Billing stops after <strong className="font-semibold">{preview.label}</strong>. Their campaign runs through that
        date and they won&apos;t be charged again.
      </p>
      <div className="grid gap-3 sm:grid-cols-2">
        <div>
          <label htmlFor="notice-date" className="block text-sm font-medium text-text">
            Notice received on
          </label>
          <input
            id="notice-date"
            type="date"
            name="noticeDate"
            defaultValue={today}
            max={today}
            required
            className={`${inputClass} mt-1`}
          />
        </div>
        <div>
          <label htmlFor="cancel-reason" className="block text-sm font-medium text-text">
            Reason <span className="font-normal text-text-muted">(optional)</span>
          </label>
          <input id="cancel-reason" name="reason" maxLength={500} autoComplete="off" className={`${inputClass} mt-1`} />
        </div>
      </div>
      <div className="flex flex-wrap gap-2">
        <button type="submit" disabled={pending} className={adminButton("danger")}>
          {pending ? "Scheduling..." : `Cancel after ${preview.label}`}
        </button>
        <button type="button" onClick={() => setPreview(null)} disabled={pending} className={adminButton("ghost")}>
          Keep billing
        </button>
      </div>
      <ActionMessage state={state} />
    </form>
  );
}

function UndoCancellation({ id, scheduledLabel, onSuccess }: { id: string; scheduledLabel: string; onSuccess: OnSuccess }) {
  const { state, action, pending } = useNonceAction(undoCancellation, onSuccess);

  return (
    <form action={action} className="space-y-2">
      <input type="hidden" name="id" value={id} />
      <button type="submit" disabled={pending} className={adminButton("secondary")}>
        {pending ? "Removing..." : "Undo scheduled cancellation"}
      </button>
      <p className="text-xs text-text-muted">Billing then continues after {scheduledLabel} as normal.</p>
      <ActionMessage state={state} />
    </form>
  );
}
