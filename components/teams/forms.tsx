"use client";

import { useActionState, useEffect, useRef, useState, type ReactNode } from "react";
import { adminButton, inputClass, selectClass } from "@/components/admin/ui";
import { cn } from "@/lib/cn";
import { IDLE, type FormState } from "@/lib/teams/form-state";

/*
 * Forms for teams and members, shared by /admin/teams and /portal/team.
 * Each takes the Server Action to call as a prop; the page decides which one
 * (admin or portal), and the action re-checks everything on the server.
 */

type Action = (prev: FormState, formData: FormData) => Promise<FormState>;

export function Feedback({ state, className }: { state: FormState; className?: string }) {
  if (state.status === "idle") return null;
  return (
    <p
      role={state.status === "error" ? "alert" : "status"}
      className={cn("mt-2 text-sm", state.status === "error" ? "text-danger" : "text-success", className)}
    >
      {state.message}
    </p>
  );
}

function Hidden({ fields }: { fields?: Record<string, string> }) {
  if (!fields) return null;
  return (
    <>
      {Object.entries(fields).map(([name, value]) => (
        <input key={name} type="hidden" name={name} value={value} />
      ))}
    </>
  );
}

/** One labeled field and a save button: rename, default share, payment contact, email, slug. */
export function SingleFieldForm({
  action,
  hidden,
  id,
  name,
  label,
  defaultValue = "",
  submitLabel = "Save",
  type = "text",
  inputMode,
  placeholder,
  suffix,
  hint,
  maxLength,
  required = true,
}: {
  action: Action;
  hidden?: Record<string, string>;
  id: string;
  name: string;
  label: string;
  defaultValue?: string;
  submitLabel?: string;
  type?: "text" | "email";
  inputMode?: "text" | "email" | "decimal";
  placeholder?: string;
  suffix?: string;
  hint?: ReactNode;
  maxLength?: number;
  required?: boolean;
}) {
  const [state, formAction, pending] = useActionState(action, IDLE);
  return (
    <form action={formAction} noValidate>
      <Hidden fields={hidden} />
      <label htmlFor={id} className="block text-sm font-medium text-text">
        {label}
      </label>
      <div className="mt-1.5 flex flex-col gap-2 sm:flex-row sm:items-center">
        <div className="relative flex-1">
          <input
            id={id}
            name={name}
            type={type}
            inputMode={inputMode}
            defaultValue={defaultValue}
            placeholder={placeholder}
            maxLength={maxLength}
            required={required}
            autoComplete="off"
            className={cn(inputClass, suffix && "pr-8")}
          />
          {suffix && <span className="pointer-events-none absolute inset-y-0 right-3 flex items-center text-sm text-text-muted">{suffix}</span>}
        </div>
        <button type="submit" disabled={pending} className={adminButton("secondary", "shrink-0")}>
          {pending ? "Saving..." : submitLabel}
        </button>
      </div>
      {hint && <p className="mt-1.5 text-xs text-text-muted">{hint}</p>}
      <Feedback state={state} />
    </form>
  );
}

/** Name and phone. */
export function ProfileForm({
  action,
  hidden,
  idPrefix,
  name,
  phone,
}: {
  action: Action;
  hidden?: Record<string, string>;
  idPrefix: string;
  name: string;
  phone: string | null;
}) {
  const [state, formAction, pending] = useActionState(action, IDLE);
  return (
    <form action={formAction} noValidate className="space-y-3">
      <Hidden fields={hidden} />
      <div>
        <label htmlFor={`${idPrefix}-name`} className="block text-sm font-medium text-text">
          Name
        </label>
        <input id={`${idPrefix}-name`} name="name" defaultValue={name} required maxLength={80} autoComplete="name" className={cn(inputClass, "mt-1.5")} />
      </div>
      <div>
        <label htmlFor={`${idPrefix}-phone`} className="block text-sm font-medium text-text">
          Phone <span className="font-normal text-text-muted">(optional)</span>
        </label>
        <input
          id={`${idPrefix}-phone`}
          name="phone"
          type="tel"
          inputMode="tel"
          defaultValue={phone ?? ""}
          maxLength={40}
          autoComplete="tel"
          className={cn(inputClass, "mt-1.5")}
        />
      </div>
      <button type="submit" disabled={pending} className={adminButton("secondary")}>
        {pending ? "Saving..." : "Save"}
      </button>
      <Feedback state={state} />
    </form>
  );
}

/** Add a rep or team admin to a team. */
export function InviteMemberForm({
  action,
  hidden,
  idPrefix = "invite",
}: {
  action: Action;
  hidden?: Record<string, string>;
  idPrefix?: string;
}) {
  const [state, formAction, pending] = useActionState(action, IDLE);
  const formRef = useRef<HTMLFormElement>(null);
  useEffect(() => {
    if (state.status === "ok") formRef.current?.reset();
  }, [state]);

  return (
    <form ref={formRef} action={formAction} noValidate className="space-y-3">
      <Hidden fields={hidden} />
      <div>
        <label htmlFor={`${idPrefix}-name`} className="block text-sm font-medium text-text">
          Name
        </label>
        <input id={`${idPrefix}-name`} name="name" required maxLength={80} autoComplete="off" className={cn(inputClass, "mt-1.5")} />
      </div>
      <div>
        <label htmlFor={`${idPrefix}-email`} className="block text-sm font-medium text-text">
          Email
        </label>
        <input
          id={`${idPrefix}-email`}
          name="email"
          type="email"
          inputMode="email"
          required
          autoComplete="off"
          placeholder="name@example.com"
          className={cn(inputClass, "mt-1.5")}
        />
      </div>
      <div>
        <label htmlFor={`${idPrefix}-phone`} className="block text-sm font-medium text-text">
          Phone <span className="font-normal text-text-muted">(optional)</span>
        </label>
        <input id={`${idPrefix}-phone`} name="phone" type="tel" inputMode="tel" maxLength={40} autoComplete="off" className={cn(inputClass, "mt-1.5")} />
      </div>
      <fieldset>
        <legend className="text-sm font-medium text-text">Role</legend>
        <div className="mt-1.5 flex flex-wrap gap-x-5 gap-y-2 text-sm text-text">
          <label className="inline-flex items-center gap-2">
            <input type="radio" name="role" value="rep" defaultChecked className="accent-accent" />
            Rep
          </label>
          <label className="inline-flex items-center gap-2">
            <input type="radio" name="role" value="team_admin" className="accent-accent" />
            Team admin
          </label>
        </div>
      </fieldset>
      <button type="submit" disabled={pending} className={adminButton("primary")}>
        {pending ? "Adding..." : "Add and email them"}
      </button>
      <Feedback state={state} />
    </form>
  );
}

/** A button with a confirm step: deactivate, reactivate, promote, demote. */
export function ConfirmActionButton({
  action,
  hidden,
  label,
  confirmText,
  confirmLabel,
  danger = false,
}: {
  action: Action;
  hidden: Record<string, string>;
  label: string;
  confirmText: string;
  confirmLabel: string;
  danger?: boolean;
}) {
  const [confirming, setConfirming] = useState(false);
  const [state, formAction, pending] = useActionState(action, IDLE);

  if (!confirming) {
    return (
      <div>
        <button
          type="button"
          onClick={() => setConfirming(true)}
          className={adminButton("secondary", danger ? "text-danger hover:text-danger" : undefined)}
        >
          {label}
        </button>
        <Feedback state={state} />
      </div>
    );
  }

  return (
    <form action={formAction} className="rounded-lg border border-border-bright bg-bg/40 p-3">
      <Hidden fields={hidden} />
      <p className="text-sm text-text">{confirmText}</p>
      <div className="mt-2.5 flex flex-wrap gap-2">
        <button type="submit" disabled={pending} className={adminButton(danger ? "danger" : "primary")}>
          {pending ? "Saving..." : confirmLabel}
        </button>
        <button type="button" onClick={() => setConfirming(false)} disabled={pending} className={adminButton("ghost")}>
          Cancel
        </button>
      </div>
      <Feedback state={state} />
    </form>
  );
}

/** Dioshift admins: turn a team off and choose where its clients go (House by default). */
export function DeactivateTeamForm({
  action,
  teamId,
  teamName,
  otherTeams,
}: {
  action: Action;
  teamId: string;
  teamName: string;
  otherTeams: { id: string; name: string }[];
}) {
  const [confirming, setConfirming] = useState(false);
  const [state, formAction, pending] = useActionState(action, IDLE);

  return (
    <form action={formAction} className="space-y-3">
      <input type="hidden" name="teamId" value={teamId} />
      <div>
        <label htmlFor="move-to" className="block text-sm font-medium text-text">
          Move this team&apos;s clients to
        </label>
        <select id="move-to" name="moveTo" defaultValue="house" className={cn(selectClass, "mt-1.5 w-full sm:w-72")}>
          <option value="house">House (Dioshift)</option>
          {otherTeams.map((t) => (
            <option key={t.id} value={t.id}>
              {t.name}
            </option>
          ))}
        </select>
      </div>
      {!confirming ? (
        <button type="button" onClick={() => setConfirming(true)} className={adminButton("secondary", "text-danger hover:text-danger")}>
          Turn off this team
        </button>
      ) : (
        <div className="rounded-lg border border-danger/30 bg-danger/5 p-3">
          <p className="text-sm text-text">
            Turn off {teamName}? Every member loses access on their next click, and the team admins get an email.
          </p>
          <div className="mt-2.5 flex flex-wrap gap-2">
            <button type="submit" disabled={pending} className={adminButton("danger")}>
              {pending ? "Turning off..." : "Yes, turn it off"}
            </button>
            <button type="button" onClick={() => setConfirming(false)} disabled={pending} className={adminButton("ghost")}>
              Cancel
            </button>
          </div>
        </div>
      )}
      <Feedback state={state} />
    </form>
  );
}

/** Dioshift admins: a new team and its first team admin. */
export function CreateTeamForm({ action, retailCpm }: { action: Action; retailCpm: string }) {
  const [state, formAction, pending] = useActionState(action, IDLE);
  return (
    <form action={formAction} noValidate className="space-y-4">
      <div>
        <label htmlFor="team-name" className="block text-sm font-medium text-text">
          Team name
        </label>
        <input id="team-name" name="name" defaultValue="Team" required maxLength={40} autoComplete="off" className={cn(inputClass, "mt-1.5")} />
        <p className="mt-1.5 text-xs text-text-muted">The team admin can rename it later.</p>
      </div>
      <div>
        <label htmlFor="team-wholesale" className="block text-sm font-medium text-text">
          Wholesale CPM
        </label>
        <div className="relative mt-1.5">
          <span className="pointer-events-none absolute inset-y-0 left-3 flex items-center text-sm text-text-muted">$</span>
          <input
            id="team-wholesale"
            name="wholesaleCpm"
            inputMode="decimal"
            required
            autoComplete="off"
            placeholder="15.00"
            className={cn(inputClass, "pl-6")}
          />
        </div>
        <p className="mt-1.5 text-xs text-text-muted">
          What Dioshift charges the team per 1,000 impressions. Must be below the retail CPM ({retailCpm}). The team admin sets their
          reps&apos; default share.
        </p>
      </div>
      <fieldset className="space-y-3 rounded-lg border border-border p-3">
        <legend className="px-1 text-sm font-medium text-text">First team admin</legend>
        <div>
          <label htmlFor="team-admin-name" className="block text-sm font-medium text-text">
            Name
          </label>
          <input id="team-admin-name" name="adminName" required maxLength={80} autoComplete="off" className={cn(inputClass, "mt-1.5")} />
        </div>
        <div>
          <label htmlFor="team-admin-email" className="block text-sm font-medium text-text">
            Email
          </label>
          <input
            id="team-admin-email"
            name="adminEmail"
            type="email"
            inputMode="email"
            required
            autoComplete="off"
            placeholder="name@example.com"
            className={cn(inputClass, "mt-1.5")}
          />
          <p className="mt-1.5 text-xs text-text-muted">We email them how to sign in.</p>
        </div>
      </fieldset>
      <button type="submit" disabled={pending} className={adminButton("primary")}>
        {pending ? "Creating..." : "Create team"}
      </button>
      <Feedback state={state} />
    </form>
  );
}
