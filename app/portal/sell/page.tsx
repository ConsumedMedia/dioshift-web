import type { Metadata } from "next";
import Link from "next/link";
import { unstable_rethrow } from "next/navigation";
import { EmptyState, LoadError, PageHeader, Panel, PanelHeader, adminButton } from "@/components/admin/ui";
import { ShareLink } from "@/components/portal/ShareLink";
import { requirePortal } from "@/lib/auth/portal";
import { listLinkMembers, type LinkMemberView } from "@/lib/portal/data";
import { repLinkUrl } from "@/lib/rep-links";
import { getSiteUrl } from "@/lib/site-url";

export const metadata: Metadata = { title: "Sell" };

/** The selling hub. Stage 2 has the rep link; sending invites and signing up with a client come later. */
export default async function SellPage() {
  const session = await requirePortal();

  let me: LinkMemberView | undefined;
  let siteUrl: string;
  try {
    me = (await listLinkMembers(session)).find((m) => m.id === session.memberId);
    siteUrl = getSiteUrl();
  } catch (err) {
    unstable_rethrow(err);
    console.error("[portal] Sell failed to load:", err);
    return (
      <>
        <PageHeader title="Sell" />
        <LoadError what="your link" />
      </>
    );
  }

  return (
    <>
      <PageHeader title="Sell" description="Share your link. Clients who sign up through it are credited to you." />

      <Panel className="max-w-2xl">
        <PanelHeader title="My link" />
        {me ? (
          <div className="space-y-4 px-4 py-4">
            <p className="text-sm text-text-dim">
              Opens dioshift.com with your name at the top of every page. The client picks a plan and signs up.
            </p>
            <p className="break-all rounded-lg border border-border bg-white/[0.03] px-3 py-2 font-mono text-sm text-text">
              {repLinkUrl(siteUrl, me.slug)}
            </p>
            <ShareLink url={repLinkUrl(siteUrl, me.slug)} title="Dioshift Streaming TV" />
            <div className="border-t border-border pt-4">
              <Link href="/portal/sell/link" className={adminButton("primary")}>
                Link for a plan, and QR code
              </Link>
              <p className="mt-2 text-xs text-text-muted">Make a link that opens signup with a plan already picked, and download a QR code.</p>
            </div>
          </div>
        ) : (
          <EmptyState title="No link yet">Your link shows here once your account is active.</EmptyState>
        )}
      </Panel>
    </>
  );
}
