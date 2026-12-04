import type { Metadata } from "next";
import Link from "next/link";
import { unstable_rethrow } from "next/navigation";
import { CopyButton } from "@/components/admin/CopyButton";
import { adminIcons } from "@/components/admin/icons";
import { Badge, BillingBadge, CampaignBadge, CreativeBadge } from "@/components/admin/StatusBadge";
import { EmptyState, LoadError, PageHeader, Panel, adminButton } from "@/components/admin/ui";
import { requireAdmin } from "@/lib/admin/auth";
import { clientsQueryString, filterClients, hasFilters, parseClientsQuery } from "@/lib/admin/clients-query";
import { listSignups } from "@/lib/admin/data";
import { filterOptions, loadOwnerDirectory, soldByOf, type OwnerDirectory } from "@/lib/admin/sold-by";
import { formatCents, formatCount, formatDate } from "@/lib/admin/format";
import { campaignStatus, cancelScheduled } from "@/lib/admin/status";
import { formatPhone, mailtoHref, phoneHref } from "@/lib/admin/submission";
import { cn } from "@/lib/cn";
import type { SignupRow } from "@/lib/signups";
import { ClientFilters } from "./ClientFilters";
import { QuickViewButton, QuickViewProvider } from "./ClientQuickView";

export const metadata: Metadata = { title: "Clients" };

export default async function ClientsPage({ searchParams }: PageProps<"/admin/clients">) {
  await requireAdmin();
  const query = parseClientsQuery(await searchParams);
  const qs = clientsQueryString(query);
  const filtered = hasFilters(query);

  let all: SignupRow[];
  try {
    all = await listSignups();
  } catch (err) {
    unstable_rethrow(err);
    console.error("[admin] Clients failed to load:", err);
    return (
      <>
        <PageHeader title="Clients" />
        <LoadError what="clients" />
      </>
    );
  }

  // Team and rep names for "Sold by" and the filters. If they can't load, the list still shows.
  let directory: OwnerDirectory | null = null;
  try {
    directory = await loadOwnerDirectory();
  } catch (err) {
    unstable_rethrow(err);
    console.error("[admin] Team names failed to load for the clients list:", err);
  }
  const soldBy = (row: SignupRow) => (directory ? soldByOf(row, directory) : row.team_id ? "Team" : "House");

  const now = new Date();
  const rows = filterClients(all, query, now);

  return (
    <>
      <PageHeader
        title="Clients"
        description={filtered ? `${rows.length} of ${all.length} signups` : `${all.length} signups`}
        actions={
          <a href={`/api/admin/clients/export${qs}`} download className={adminButton("secondary")}>
            {adminIcons.download}
            Export CSV
          </a>
        }
      />

      {/* key: reset the inputs when the URL changes (back button, Clear filters). */}
      <ClientFilters key={qs} query={query} filtered={filtered} owners={directory ? filterOptions(directory) : null} />

      {rows.length === 0 ? (
        <Panel>
          <EmptyState title={filtered ? "No clients match" : "No signups yet"}>
            {filtered && (
              <Link href="/admin/clients" className="text-accent-soft hover:text-accent">
                Clear filters
              </Link>
            )}
          </EmptyState>
        </Panel>
      ) : (
        <QuickViewProvider qs={qs}>
          {/* Desktop: table. The business link covers the row; links and buttons sit above it (relative z-10). */}
          <Panel className="hidden overflow-x-auto lg:block">
            <table className="w-full text-left text-sm">
              <thead className="border-b border-border text-xs text-text-muted">
                <tr>
                  <th className="px-4 py-2.5 font-medium">Business</th>
                  <th className="px-2.5 py-2.5 font-medium">Contact</th>
                  <th className="px-2.5 py-2.5 font-medium">Sold by</th>
                  <th className="px-2.5 py-2.5 font-medium">Phone</th>
                  <th className="px-2.5 py-2.5 font-medium">Email</th>
                  <th className="px-2.5 py-2.5 text-right font-medium">Plan</th>
                  <th className="px-2.5 py-2.5 font-medium">Billing</th>
                  <th className="px-2.5 py-2.5 font-medium">Campaign</th>
                  <th className="py-2.5 pl-1 pr-3 font-medium">
                    <span className="sr-only">Quick view</span>
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {rows.map((row) => (
                  <tr key={row.id} className="relative hover:bg-white/[0.03]">
                    <td className="max-w-44 px-4 py-2.5">
                      <Link
                        href={`/admin/clients/${row.id}${qs}`}
                        className="block truncate font-medium text-text after:absolute after:inset-0"
                      >
                        {row.business_name}
                      </Link>
                      <span className="block whitespace-nowrap text-xs text-text-muted">Signed up {formatDate(row.created_at)}</span>
                    </td>
                    <td className="max-w-36 truncate px-2.5 py-2.5 text-text-dim">{row.contact_name}</td>
                    <td className="max-w-40 truncate px-2.5 py-2.5 text-text-dim" title={soldBy(row)}>
                      {soldBy(row)}
                    </td>
                    <td className="whitespace-nowrap px-2.5 py-1.5">
                      <ContactValue kind="phone" row={row} />
                    </td>
                    <td className="max-w-44 px-2.5 py-1.5">
                      <ContactValue kind="email" row={row} />
                    </td>
                    <td className="whitespace-nowrap px-2.5 py-2.5 text-right tabular-nums">
                      <span className="block text-text">{formatCents(row.monthly_price_cents)}</span>
                      <span className="block text-xs text-text-muted">{formatCount(row.impressions)}</span>
                    </td>
                    <td className="px-2.5 py-2.5">
                      <span className="flex flex-wrap items-center gap-1">
                        <BillingBadge row={row} now={now} />
                        <CancelsBadge row={row} now={now} />
                      </span>
                    </td>
                    <td className="px-2.5 py-2.5">
                      <span className="flex flex-wrap items-center gap-1">
                        <CampaignBadge row={row} />
                        <span className="inline-flex items-center gap-1 text-xs text-text-muted">
                          Creative <CreativeBadge row={row} />
                        </span>
                      </span>
                      <LiveSince row={row} className="mt-0.5 block" />
                    </td>
                    <td className="py-1.5 pl-1 pr-3 text-right">
                      <QuickViewButton id={row.id} businessName={row.business_name} variant="icon" className="relative z-10" />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </Panel>

          {/* Phone and tablet: cards. The business link covers the card; the buttons sit above it. */}
          <ul className="space-y-2 lg:hidden">
            {rows.map((row) => (
              <li key={row.id} className="relative rounded-xl border border-border bg-surface/70 px-4 py-3 has-[a:active]:bg-white/[0.04]">
                <div className="flex items-start justify-between gap-3">
                  <Link
                    href={`/admin/clients/${row.id}${qs}`}
                    className="min-w-0 truncate text-[15px] font-semibold text-text after:absolute after:inset-0 after:rounded-xl"
                  >
                    {row.business_name}
                  </Link>
                  <p className="shrink-0 text-sm tabular-nums text-text">{formatCents(row.monthly_price_cents)}</p>
                </div>
                <div className="mt-2 flex flex-wrap items-center gap-1.5">
                  <BillingBadge row={row} now={now} />
                  <CancelsBadge row={row} now={now} />
                  <CampaignBadge row={row} />
                  <LiveSince row={row} />
                  <span className="inline-flex items-center gap-1 text-xs text-text-muted">
                    Creative <CreativeBadge row={row} />
                  </span>
                </div>
                <p className="mt-2 truncate text-xs text-text-dim">
                  {formatCount(row.impressions)} impressions · {formatDate(row.created_at)}
                </p>
                <p className="mt-1 truncate text-xs text-text-dim">Sold by {soldBy(row)}</p>
                <p className="mt-3 truncate text-sm font-medium text-text">{row.contact_name}</p>
                <div className="relative z-10 mt-2 grid grid-cols-2 gap-2">
                  <ContactButton kind="phone" row={row} />
                  <ContactButton kind="email" row={row} />
                  <QuickViewButton id={row.id} businessName={row.business_name} className="col-span-2 h-10" />
                </div>
              </li>
            ))}
          </ul>
        </QuickViewProvider>
      )}
    </>
  );
}

/** "Cancels Dec 15, 2026" while a cancellation is scheduled. */
function CancelsBadge({ row, now }: { row: SignupRow; now: Date }) {
  if (!cancelScheduled(row, now)) return null;
  return <Badge tone="amber">Cancels {formatDate(row.cancel_effective_at)}</Badge>;
}

/** "Live since Nov 3, 2026" on live campaigns. */
function LiveSince({ row, className }: { row: SignupRow; className?: string }) {
  if (campaignStatus(row) !== "live" || !row.launched_at) return null;
  return <span className={cn("whitespace-nowrap text-xs text-text-muted", className)}>Live since {formatDate(row.launched_at)}</span>;
}

function contactOf(kind: "phone" | "email", row: SignupRow) {
  return kind === "phone"
    ? { shown: formatPhone(row.phone), href: phoneHref(row.phone) }
    : { shown: row.email.trim(), href: mailtoHref(row.email) };
}

/** Phone or email in the desktop table: a tel: or mailto: link and a copy button. */
function ContactValue({ kind, row }: { kind: "phone" | "email"; row: SignupRow }) {
  const { shown, href } = contactOf(kind, row);
  if (!shown) return <span className="text-text-muted">Not given</span>;
  return (
    <span className="relative z-10 flex min-w-0 items-center gap-0.5">
      {href ? (
        <a href={href} className="min-w-0 truncate text-text-dim hover:text-accent-soft">
          {shown}
        </a>
      ) : (
        <span className="min-w-0 truncate text-text-dim">{shown}</span>
      )}
      <CopyButton value={shown} label={`${kind} for ${row.contact_name || row.business_name}`} />
    </span>
  );
}

/** Call or Email on a phone card, with a copy button joined to it. */
function ContactButton({ kind, row }: { kind: "phone" | "email"; row: SignupRow }) {
  const { shown, href } = contactOf(kind, row);
  const verb = kind === "phone" ? "Call" : "Email";
  if (!href) return <span className={adminButton("secondary", "h-10 opacity-50")}>No {kind}</span>;
  return (
    <span className="flex min-w-0 rounded-lg border border-border-bright bg-white/[0.03]">
      <a
        href={href}
        aria-label={`${verb} ${shown}`}
        className="inline-flex h-10 min-w-0 flex-1 items-center justify-center gap-1.5 rounded-l-lg text-sm font-medium text-text hover:bg-white/[0.07] [&_svg]:size-4"
      >
        {kind === "phone" ? adminIcons.phone : adminIcons.mail}
        {verb}
      </a>
      <span className="flex items-center border-l border-border-bright px-1">
        <CopyButton value={shown} label={`${kind} ${shown}`} />
      </span>
    </span>
  );
}
