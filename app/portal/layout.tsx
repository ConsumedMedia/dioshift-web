import type { Metadata, Viewport } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { adminIcons } from "@/components/admin/icons";
import { Skeleton } from "@/components/admin/ui";
import { PanelNav, type PanelNavItem } from "@/components/panel/PanelNav";
import { requirePortal, type PortalSession } from "@/lib/auth/portal";
import { roleLabel } from "@/lib/teams/types";

/*
 * The portal for team admins and reps. Private, never indexed.
 *
 * The session check runs at request time behind the Suspense boundary, so
 * nothing below it is prerendered or cached. Each page and action also calls
 * requirePortal() or requireTeamAdmin() itself: on client navigation this
 * layout isn't re-rendered, and the page check is what protects it.
 */

export const metadata: Metadata = {
  title: { default: "Portal", template: "%s | Dioshift" },
  robots: { index: false, follow: false, nocache: true, googleBot: { index: false, follow: false } },
  // Not "no-referrer": that makes browsers send Origin: null and breaks Server Actions (see proxy.ts).
  referrer: "same-origin",
};

/** viewport-fit=cover so the phone tab bar can respect the iOS safe area. */
export const viewport: Viewport = {
  viewportFit: "cover",
  themeColor: "#0a0b0f",
  colorScheme: "dark",
};

// Portal pages always wait on the session; don't flag them for instant navigation.
export const instant = false;

export default function PortalLayout({ children }: LayoutProps<"/portal">) {
  return (
    <Suspense fallback={<ShellFallback />}>
      <Shell>{children}</Shell>
    </Suspense>
  );
}

function portalNavItems(session: PortalSession): PanelNavItem[] {
  const items: PanelNavItem[] = [
    { href: "/portal", label: "Overview", icon: "overview" },
    { href: "/portal/sell", label: "Sell", icon: "sell" },
  ];
  if (session.role === "team_admin") items.push({ href: "/portal/team", label: "Team", icon: "teams" });
  items.push({ href: "/portal/account", label: "Account", icon: "account" });
  return items;
}

async function Shell({ children }: { children: React.ReactNode }) {
  const session = await requirePortal();
  const showShareBanner = session.role === "team_admin" && !session.teamHasDefaultShare;

  return (
    <div className="relative z-10 flex min-h-dvh flex-1 flex-col">
      <PanelNav
        homeHref="/portal"
        label={roleLabel(session.teamName, session.role)}
        areaName="Portal"
        items={portalNavItems(session)}
        email={session.email}
      />
      <main className="flex-1 px-4 pb-[calc(5.5rem+env(safe-area-inset-bottom))] pt-5 md:ml-60 md:px-8 md:pb-10 md:pt-8">
        <div className="mx-auto w-full max-w-6xl">
          {showShareBanner && <DefaultShareBanner />}
          {children}
        </div>
      </main>
    </div>
  );
}

/** Team admins only, until the team's default rep share is set. */
function DefaultShareBanner() {
  return (
    <div role="status" className="mb-5 flex flex-wrap items-center gap-x-3 gap-y-2 rounded-lg border border-gold/35 bg-gold/10 px-3 py-2.5 text-sm text-gold">
      <span className="shrink-0 [&_svg]:size-4">{adminIcons.warning}</span>
      <p className="min-w-0 flex-1 font-medium">Set your reps&apos; default share so their earnings show correctly.</p>
      <Link href="/portal/team#default-share" className="shrink-0 font-semibold underline underline-offset-2 hover:no-underline">
        Set it now
      </Link>
    </div>
  );
}

function ShellFallback() {
  return (
    <div className="relative z-10 flex-1 px-4 pt-5 md:ml-60 md:px-8 md:pt-8">
      <div className="fixed inset-y-0 left-0 hidden w-60 border-r border-border bg-surface/90 md:block" />
      <div className="mx-auto w-full max-w-6xl space-y-4">
        <Skeleton className="h-7 w-40" />
        <Skeleton className="h-28" />
        <Skeleton className="h-64" />
      </div>
    </div>
  );
}
