"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { adminIcons } from "@/components/admin/icons";
import { signOut } from "@/lib/auth/actions";
import { cn } from "@/lib/cn";

/*
 * Signed-in chrome shared by /admin and /portal: desktop sidebar at md and
 * up, phone top bar plus bottom tab bar (with iOS safe area padding).
 * The items come from the layout, so each area decides what it shows.
 */

export type PanelIcon = "overview" | "clients" | "messages" | "admins" | "teams" | "account" | "sell";

export interface PanelNavItem {
  href: string;
  label: string;
  icon: PanelIcon;
  /** Unread count shown as a badge, if any. */
  badge?: number;
}

function useIsActive(homeHref: string) {
  const pathname = usePathname();
  return (href: string) => (href === homeHref ? pathname === href : pathname === href || pathname.startsWith(`${href}/`));
}

function CountBadge({ count, className }: { count: number; className?: string }) {
  if (count <= 0) return null;
  return (
    <span
      className={cn(
        "inline-flex min-w-5 items-center justify-center rounded-full bg-accent px-1.5 text-[11px] font-semibold leading-5 text-white",
        className,
      )}
    >
      <span className="sr-only">, </span>
      {count > 99 ? "99+" : count}
      <span className="sr-only"> unread</span>
    </span>
  );
}

export function PanelWordmark({ href, label }: { href: string; label: string }) {
  return (
    <Link
      href={href}
      className="inline-flex min-w-0 items-center gap-2 font-logo text-[17px] font-extrabold tracking-[-0.5px] text-text"
    >
      <span aria-hidden className="size-2 shrink-0 rounded-full bg-accent shadow-[0_0_12px_rgba(79,142,255,0.7)]" />
      Dioshift
      <span className="max-w-[9.5rem] truncate rounded border border-border-bright px-1 py-px font-sans text-[10px] font-medium uppercase tracking-wider text-text-dim">
        {label}
      </span>
    </Link>
  );
}

/** Desktop sidebar plus the phone top bar and bottom tab bar. */
export function PanelNav({
  homeHref,
  label,
  areaName,
  items,
  email,
}: {
  /** "/admin" or "/portal": the overview, active only on an exact match. */
  homeHref: string;
  /** The wordmark badge: "Admin", "Saga Admin", "Saga Rep". */
  label: string;
  /** For screen readers: "Admin", "Portal". */
  areaName: string;
  items: PanelNavItem[];
  email: string;
}) {
  const isActive = useIsActive(homeHref);

  return (
    <>
      {/* Desktop sidebar */}
      <aside className="fixed inset-y-0 left-0 z-30 hidden w-60 flex-col border-r border-border bg-surface/90 backdrop-blur md:flex">
        <div className="flex h-16 items-center px-5">
          <PanelWordmark href={homeHref} label={label} />
        </div>
        <nav aria-label={areaName} className="flex-1 px-3 py-2">
          <ul className="space-y-0.5">
            {items.map((item) => {
              const active = isActive(item.href);
              return (
                <li key={item.href}>
                  <Link
                    href={item.href}
                    aria-current={active ? "page" : undefined}
                    className={cn(
                      "flex items-center gap-3 rounded-lg px-3 py-2 text-sm transition-colors",
                      active ? "bg-white/[0.07] text-text" : "text-text-dim hover:bg-white/[0.04] hover:text-text",
                    )}
                  >
                    <span className={active ? "text-accent" : undefined}>{adminIcons[item.icon]}</span>
                    <span className="flex-1">{item.label}</span>
                    {item.badge !== undefined && <CountBadge count={item.badge} />}
                  </Link>
                </li>
              );
            })}
          </ul>
        </nav>
        <div className="border-t border-border p-4">
          <p className="text-xs text-text-muted">Signed in as</p>
          <p className="mt-0.5 truncate text-sm text-text" title={email}>
            {email}
          </p>
          <form action={signOut} className="mt-3">
            <button
              type="submit"
              className="inline-flex items-center gap-2 rounded-lg border border-border-bright px-3 py-1.5 text-sm text-text-dim transition-colors hover:border-white/25 hover:text-text"
            >
              {adminIcons.signOut}
              Sign out
            </button>
          </form>
        </div>
      </aside>

      {/* Phone top bar */}
      <header className="sticky top-0 z-30 border-b border-border bg-bg/90 pt-[env(safe-area-inset-top)] backdrop-blur md:hidden">
        <div className="flex h-14 items-center justify-between gap-3 px-4">
          <PanelWordmark href={homeHref} label={label} />
          <form action={signOut}>
            <button
              type="submit"
              aria-label={`Sign out (${email})`}
              title={`Sign out (${email})`}
              className="-mr-2 inline-flex size-10 items-center justify-center rounded-lg text-text-dim hover:text-text"
            >
              {adminIcons.signOut}
            </button>
          </form>
        </div>
      </header>

      {/* Phone bottom tab bar */}
      <nav
        aria-label={areaName}
        className="fixed inset-x-0 bottom-0 z-30 border-t border-border bg-surface/95 pb-[env(safe-area-inset-bottom)] backdrop-blur md:hidden"
      >
        <ul className="grid h-16" style={{ gridTemplateColumns: `repeat(${items.length}, minmax(0, 1fr))` }}>
          {items.map((item) => {
            const active = isActive(item.href);
            return (
              <li key={item.href}>
                <Link
                  href={item.href}
                  aria-current={active ? "page" : undefined}
                  className={cn(
                    "relative flex h-full flex-col items-center justify-center gap-1 text-[11px] font-medium",
                    active ? "text-accent" : "text-text-dim",
                  )}
                >
                  <span className="relative">
                    {adminIcons[item.icon]}
                    {item.badge !== undefined && (
                      <CountBadge count={item.badge} className="absolute -top-1.5 left-3.5 min-w-4 px-1 text-[10px] leading-4" />
                    )}
                  </span>
                  {item.label}
                </Link>
              </li>
            );
          })}
        </ul>
      </nav>
    </>
  );
}
