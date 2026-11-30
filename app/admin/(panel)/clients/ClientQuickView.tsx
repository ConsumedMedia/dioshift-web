"use client";

import Link from "next/link";
import { createContext, useCallback, useContext, useEffect, useId, useRef, useState, type ReactNode } from "react";
import { CopyButton } from "@/components/admin/CopyButton";
import { adminIcons } from "@/components/admin/icons";
import { SubmissionFieldList } from "@/components/admin/SubmissionFields";
import { Skeleton, adminButton } from "@/components/admin/ui";
import type { ClientSubmission } from "@/lib/admin/submission";
import { cn } from "@/lib/cn";

/*
 * Quick view of a client's submitted information, opened from the clients list.
 * Desktop: a panel that slides in from the right. Phone: a full-screen sheet.
 *
 * A native modal <dialog>: the page behind is inert, Tab stays inside, and
 * Escape closes it. Focus goes to the close button on open and back to the
 * row's Quick view button on close. The page behind is kept from scrolling.
 *
 * The data is fetched when the panel opens, from the admin-only route
 * /api/admin/clients/[id]/summary, so the list page never carries every
 * client's full submission.
 */

interface Target {
  id: string;
  businessName: string;
}

type Loaded =
  | { status: "loading" }
  | { status: "ok"; client: ClientSubmission }
  | { status: "error"; message: string };

type Open = (target: Target, trigger: HTMLElement) => void;

const QuickViewContext = createContext<Open | null>(null);

export function QuickViewProvider({ qs, children }: { qs: string; children: ReactNode }) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  const triggerRef = useRef<HTMLElement | null>(null);
  const restoreOverflow = useRef<string | null>(null);
  const [target, setTarget] = useState<Target | null>(null);
  const [loaded, setLoaded] = useState<Loaded>({ status: "loading" });
  const [attempt, setAttempt] = useState(0);
  const titleId = useId();

  const unlockScroll = useCallback(() => {
    if (restoreOverflow.current === null) return;
    document.documentElement.style.overflow = restoreOverflow.current;
    restoreOverflow.current = null;
  }, []);

  const open = useCallback<Open>((next, trigger) => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    triggerRef.current = trigger;
    setTarget(next);
    setLoaded({ status: "loading" });
    if (restoreOverflow.current === null) {
      restoreOverflow.current = document.documentElement.style.overflow;
      document.documentElement.style.overflow = "hidden";
    }
    if (!dialog.open) dialog.showModal();
    closeRef.current?.focus();
  }, []);

  const close = useCallback(() => dialogRef.current?.close(), []);

  // Runs for every way the dialog closes: the close button, Escape, the backdrop, Open full page.
  const onClose = () => {
    unlockScroll();
    setTarget(null);
    const trigger = triggerRef.current;
    triggerRef.current = null;
    if (trigger?.isConnected) trigger.focus();
  };

  useEffect(() => unlockScroll, [unlockScroll]);

  useEffect(() => {
    if (!target) return;
    const controller = new AbortController();
    (async () => {
      try {
        const res = await fetch(`/api/admin/clients/${encodeURIComponent(target.id)}/summary`, {
          cache: "no-store",
          redirect: "manual",
          signal: controller.signal,
        });
        if (res.status === 401 || res.type === "opaqueredirect") {
          setLoaded({ status: "error", message: "You're signed out. Refresh the page to sign in again." });
          return;
        }
        const body = (await res.json().catch(() => null)) as { ok: true; client: ClientSubmission } | { ok: false; error: string } | null;
        if (body?.ok) setLoaded({ status: "ok", client: body.client });
        else setLoaded({ status: "error", message: body?.error ?? "Couldn't load this client. Please try again." });
      } catch {
        if (!controller.signal.aborted) {
          setLoaded({ status: "error", message: "Couldn't load this client. Check your connection and try again." });
        }
      }
    })();
    return () => controller.abort();
  }, [target, attempt]);

  const client = loaded.status === "ok" && loaded.client.id === target?.id ? loaded.client : null;

  return (
    <QuickViewContext.Provider value={open}>
      {children}
      <dialog
        ref={dialogRef}
        aria-labelledby={titleId}
        onClose={onClose}
        // A click on the dialog element itself is a click on the backdrop: the panel fills the dialog.
        onClick={(e) => {
          if (e.target === e.currentTarget) close();
        }}
        className={cn(
          "fixed inset-0 m-0 h-dvh max-h-none w-full max-w-none overflow-hidden border-0 bg-surface p-0 text-text",
          "md:left-auto md:right-0 md:w-[30rem] md:border-l md:border-border-bright md:shadow-2xl",
          "backdrop:bg-black/60",
          "transition-transform duration-200 ease-out motion-reduce:transition-none",
          "starting:open:translate-y-8 md:starting:open:translate-x-full md:starting:open:translate-y-0",
        )}
      >
        <div className="flex h-full flex-col">
          <header className="border-b border-border px-4 pb-3 pt-[calc(0.75rem+env(safe-area-inset-top))] md:pt-4">
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <p className="text-xs font-medium uppercase tracking-wider text-text-muted">Quick view</p>
                <h2 id={titleId} className="mt-0.5 break-words text-lg font-semibold tracking-tight text-text">
                  {client?.businessName ?? target?.businessName ?? "Client"}
                </h2>
                {client && (
                  <p className="mt-0.5 text-xs text-text-dim">
                    Billing {client.billingLabel} · Campaign {client.campaignLabel}
                  </p>
                )}
              </div>
              <button
                ref={closeRef}
                type="button"
                onClick={close}
                aria-label="Close quick view"
                className="-mr-1.5 inline-flex size-10 shrink-0 items-center justify-center rounded-lg text-text-dim hover:bg-white/[0.06] hover:text-text"
              >
                {adminIcons.close}
              </button>
            </div>
            <div className="mt-3 flex flex-wrap gap-2">
              {client ? (
                <CopyButton value={client.text} label="Copy all" variant="button" className="flex-1 sm:flex-none" />
              ) : (
                <button type="button" disabled className={adminButton("secondary", "flex-1 sm:flex-none")}>
                  <span className="[&_svg]:size-4">{adminIcons.copy}</span>
                  Copy all
                </button>
              )}
              {target && (
                <Link
                  href={`/admin/clients/${target.id}${qs}`}
                  onClick={close}
                  className={adminButton("secondary", "flex-1 sm:flex-none")}
                >
                  Open full page
                </Link>
              )}
            </div>
          </header>

          <div className="flex-1 overflow-y-auto overscroll-contain pb-[calc(1rem+env(safe-area-inset-bottom))]">
            {client ? (
              client.sections.map((section) => (
                <section key={section.id} aria-labelledby={`${titleId}-${section.id}`} className="border-b border-border last:border-b-0">
                  <h3 id={`${titleId}-${section.id}`} className="px-4 pb-1 pt-4 text-xs font-semibold uppercase tracking-wider text-text-muted">
                    {section.title}
                  </h3>
                  <SubmissionFieldList fields={section.fields} />
                </section>
              ))
            ) : loaded.status === "error" ? (
              <div role="alert" className="space-y-3 px-4 py-6">
                <p className="text-sm text-danger">{loaded.message}</p>
                <button type="button" onClick={() => setAttempt((n) => n + 1)} className={adminButton("secondary")}>
                  Try again
                </button>
              </div>
            ) : (
              <div className="space-y-3 px-4 py-5" aria-busy="true">
                <span className="sr-only">Loading</span>
                <Skeleton className="h-4 w-24" />
                <Skeleton className="h-24" />
                <Skeleton className="h-4 w-24" />
                <Skeleton className="h-32" />
                <Skeleton className="h-4 w-24" />
                <Skeleton className="h-40" />
              </div>
            )}
          </div>
        </div>
      </dialog>
    </QuickViewContext.Provider>
  );
}

/** Opens the quick view for one client. "icon" for the desktop table, "button" for phone cards. */
export function QuickViewButton({
  id,
  businessName,
  variant = "button",
  className,
}: {
  id: string;
  businessName: string;
  variant?: "icon" | "button";
  className?: string;
}) {
  const open = useContext(QuickViewContext);
  if (!open) throw new Error("QuickViewButton must be inside QuickViewProvider.");
  return (
    <button
      type="button"
      onClick={(e) => open({ id, businessName }, e.currentTarget)}
      aria-haspopup="dialog"
      aria-label={`Quick view of ${businessName}`}
      title={variant === "icon" ? "Quick view" : undefined}
      className={
        variant === "icon"
          ? cn(
              "inline-flex size-8 items-center justify-center rounded-md text-text-dim transition-colors hover:bg-white/[0.06] hover:text-text [&_svg]:size-4",
              className,
            )
          : adminButton("secondary", className)
      }
    >
      <span className="[&_svg]:size-4">{adminIcons.quickView}</span>
      {variant === "button" && "Quick view"}
    </button>
  );
}
