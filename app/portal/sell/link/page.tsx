import type { Metadata } from "next";
import Link from "next/link";
import { unstable_rethrow } from "next/navigation";
import { adminIcons } from "@/components/admin/icons";
import { EmptyState, LoadError, PageHeader, Panel, PanelHeader, adminButton } from "@/components/admin/ui";
import { LinkPicker } from "@/components/portal/LinkPicker";
import { ShareLink } from "@/components/portal/ShareLink";
import { requirePortal } from "@/lib/auth/portal";
import { findPackage, formatImpressions, formatPrice, getPriceBook } from "@/lib/packages";
import { getMyPriceBookName, listLinkMembers, type LinkMemberView } from "@/lib/portal/data";
import { qrCodesFor, svgDataUrl, type QrCodes } from "@/lib/qr";
import { CHOOSE_PACKAGE, repLinkUrl } from "@/lib/rep-links";
import { getSiteUrl } from "@/lib/site-url";
import { roleName } from "@/lib/teams/types";

export const metadata: Metadata = { title: "My link" };

const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);

/**
 * Pick a package (or "Let the client choose"), then see the link, copy it,
 * share it and download its QR code. The link is built here from the
 * member's slug: reps never type a URL. Team admins can view any active
 * member's link in their team; reps only their own (lib/portal/data.ts).
 */
export default async function SellLinkPage({ searchParams }: PageProps<"/portal/sell/link">) {
  const session = await requirePortal();
  const params = await searchParams;

  let members: LinkMemberView[];
  let priceBookName: string;
  let siteUrl: string;
  try {
    [members, priceBookName] = await Promise.all([listLinkMembers(session), getMyPriceBookName(session)]);
    siteUrl = getSiteUrl();
  } catch (err) {
    unstable_rethrow(err);
    console.error("[portal] Link page failed to load:", err);
    return (
      <>
        <BackLink />
        <PageHeader title="My link" />
        <LoadError what="your link" />
      </>
    );
  }

  // Only ids from the scoped list count, so a rep can never view someone else's link.
  const requested = one(params.member);
  const member = members.find((m) => m.id === requested) ?? members.find((m) => m.id === session.memberId) ?? members[0];
  if (!member) {
    return (
      <>
        <BackLink />
        <PageHeader title="My link" />
        <Panel>
          <EmptyState title="No link yet">Your link shows here once your account is active.</EmptyState>
        </Panel>
      </>
    );
  }

  const book = getPriceBook({ price_book: priceBookName });
  const pkg = findPackage(book, one(params.package));
  const url = repLinkUrl(siteUrl, member.slug, pkg?.id);
  const isMine = member.id === session.memberId;

  let qr: QrCodes | null = null;
  try {
    qr = await qrCodesFor(url);
  } catch (err) {
    console.error("[portal] Could not make a QR code:", err);
  }
  const fileBase = `dioshift-${member.slug}-${pkg?.id ?? "homepage"}`;

  const pickerMembers =
    session.role === "team_admin" && members.length > 1
      ? members.map((m) => ({ id: m.id, label: `${m.displayName}${m.id === session.memberId ? " (you)" : ` (${roleName(m.role)})`}` }))
      : null;

  return (
    <>
      <BackLink />
      <PageHeader
        title={isMine ? "My link" : `${member.displayName}'s link`}
        description={
          isMine
            ? "Clients who sign up through this link are credited to you."
            : `Clients who sign up through this link are credited to ${member.displayName}.`
        }
      />

      <div className="grid gap-5 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)] lg:items-start">
        <div className="min-w-0 space-y-5">
          <Panel>
            <PanelHeader title="Choose" />
            <div className="px-4 py-4">
              {/* key: reset the selects when the URL changes (back button). */}
              <LinkPicker
                key={`${member.id}:${pkg?.id ?? CHOOSE_PACKAGE}`}
                members={pickerMembers}
                memberId={member.id}
                packages={book.packages.map((p) => ({
                  id: p.id,
                  label: `${p.label}: ${formatImpressions(p.impressions)} impressions, ${formatPrice(p.monthlyPrice)}/mo`,
                }))}
                packageId={pkg?.id ?? CHOOSE_PACKAGE}
              />
            </div>
          </Panel>

          <Panel>
            <PanelHeader title="The link" />
            <div className="space-y-4 px-4 py-4">
              <p className="break-all rounded-lg border border-border bg-white/[0.03] px-3 py-2 font-mono text-sm text-text">{url}</p>
              <ShareLink url={url} title="Dioshift Streaming TV" />
              <p className="text-sm text-text-dim">
                {pkg
                  ? `Opens signup with ${pkg.label} (${formatImpressions(pkg.impressions)} impressions, ${formatPrice(pkg.monthlyPrice)}/mo) already picked. ${isMine ? "Your" : `${member.displayName}'s`} name shows on the form.`
                  : `Opens the dioshift.com homepage with ${isMine ? "your" : `${member.displayName}'s`} name at the top of every page. The client picks a plan.`}
              </p>
              <p className="text-xs text-text-muted">
                Works for 60 days on the device the client opens it on. If they open another rep&apos;s link after yours, the last link counts.
              </p>
            </div>
          </Panel>
        </div>

        <Panel className="min-w-0">
          <PanelHeader title="QR code" />
          {qr ? (
            <div className="space-y-4 px-4 py-4">
              <div className="mx-auto w-full max-w-60 rounded-xl bg-white p-2">
                {/* eslint-disable-next-line @next/next/no-img-element -- a generated data: URL, nothing to optimize */}
                <img src={svgDataUrl(qr.svg)} alt={`QR code for ${url}`} width={240} height={240} className="h-auto w-full" />
              </div>
              <div className="flex flex-wrap justify-center gap-2">
                <a href={svgDataUrl(qr.svg)} download={`${fileBase}.svg`} className={adminButton("secondary")}>
                  {adminIcons.download}
                  Download SVG
                </a>
                <a href={qr.pngDataUrl} download={`${fileBase}.png`} className={adminButton("secondary")}>
                  {adminIcons.download}
                  Download PNG
                </a>
              </div>
              <p className="text-center text-xs text-text-muted">SVG for print, PNG for slides and email.</p>
            </div>
          ) : (
            <p className="px-4 py-6 text-sm text-danger">Couldn&apos;t make the QR code. Refresh to try again.</p>
          )}
        </Panel>
      </div>
    </>
  );
}

function BackLink() {
  return (
    <Link href="/portal/sell" className="-ml-1 mb-3 inline-flex min-h-9 items-center gap-1 px-1 text-sm text-text-dim hover:text-text">
      <span className="[&_svg]:size-4">{adminIcons.back}</span>
      Back to Sell
    </Link>
  );
}
