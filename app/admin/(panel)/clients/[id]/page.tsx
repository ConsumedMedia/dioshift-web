import type { Metadata } from "next";
import Link from "next/link";
import { notFound, unstable_rethrow } from "next/navigation";
import { CollapsiblePanel } from "@/components/admin/CollapsiblePanel";
import { CopyButton } from "@/components/admin/CopyButton";
import { adminIcons } from "@/components/admin/icons";
import { BillingBadge, CampaignBadge } from "@/components/admin/StatusBadge";
import { ExternalLink, SubmissionFieldList } from "@/components/admin/SubmissionFields";
import { Alert, Empty, Field, FieldList, LoadError, Panel, PanelHeader } from "@/components/admin/ui";
import { actorLabel, describeActivity, type ActivityEntry } from "@/lib/admin/activity";
import { requireAdmin } from "@/lib/admin/auth";
import { clientsQueryString, parseClientsQuery } from "@/lib/admin/clients-query";
import { listActivity, listAssignments, listNotes, type SignupAssignment, type SignupNote } from "@/lib/admin/data";
import { loadOwnerDirectory, type OwnerDirectory } from "@/lib/admin/sold-by";
import { formatCents, formatCount, formatDate, formatDateTime, todayInNewYork, ymdInNewYork } from "@/lib/admin/format";
import { campaignStatus, cancelScheduled } from "@/lib/admin/status";
import { SERVICE_AREA, buildSubmission, sectionsById } from "@/lib/admin/submission";
import { getPackageById } from "@/lib/packages";
import { getSignup, type SignupRow } from "@/lib/signups";
import { stripeDashboardUrl } from "@/lib/stripe";
import { CampaignActions } from "./CampaignActions";
import { CancellationActions } from "./CancellationActions";
import { NotesPanel } from "./NotesPanel";
import { SoldByPanel } from "./SoldByPanel";

export const metadata: Metadata = { title: "Client" };

export default async function ClientPage({ params, searchParams }: PageProps<"/admin/clients/[id]">) {
  const session = await requireAdmin();
  const { id } = await params;
  // The list's search and filters ride along in the URL, so Back returns to the same list.
  const backHref = `/admin/clients${clientsQueryString(parseClientsQuery(await searchParams))}`;

  let row: SignupRow | null;
  try {
    row = await getSignup(id);
  } catch (err) {
    unstable_rethrow(err);
    console.error("[admin] Client failed to load:", err);
    return (
      <>
        <BackLink href={backHref} />
        <LoadError what="this client" />
      </>
    );
  }
  if (!row) notFound();

  let notes: SignupNote[] | null = null;
  let activity: ActivityEntry[] | null = null;
  try {
    [notes, activity] = await Promise.all([listNotes(row.id), listActivity(row.id)]);
  } catch (err) {
    unstable_rethrow(err);
    console.error(`[admin] Notes or history for ${row.id} failed to load:`, err);
  }

  // Sold by: each part loads on its own, so one failure doesn't hide the rest of the page.
  const signupId = row.id;
  const [directory, assignments] = await Promise.all([
    loadOwnerDirectory().catch((err: unknown): OwnerDirectory | null => {
      unstable_rethrow(err);
      console.error(`[admin] Team names for ${signupId} failed to load:`, err);
      return null;
    }),
    listAssignments(signupId).catch((err: unknown): SignupAssignment[] | null => {
      unstable_rethrow(err);
      console.error(`[admin] Ownership history for ${signupId} failed to load:`, err);
      return null;
    }),
  ]);

  const now = new Date();
  const today = todayInNewYork(now);
  const campaign = campaignStatus(row);
  const pkg = getPackageById(row.package_id);
  const billingActive = row.status === "active";
  const scheduled = cancelScheduled(row, now);
  const canManageCancellation = (row.status === "active" || row.status === "past_due") && Boolean(row.stripe_subscription_id);
  const stripeBase = stripeDashboardUrl();
  // Everything the client submitted, grouped the same way as the quick view on the list.
  const submission = buildSubmission(row, now);
  const submitted = sectionsById(submission.sections);

  return (
    <>
      <BackLink href={backHref} />

      {/* Header */}
      <header className="mb-5 space-y-3">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <h1 className="break-words text-xl font-semibold tracking-tight text-text md:text-2xl">{row.business_name}</h1>
            <p className="mt-1 text-sm text-text-dim">
              {pkg ? `${pkg.label}, ` : ""}
              {formatCount(row.impressions)} impressions · {formatCents(row.monthly_price_cents)} / month
            </p>
          </div>
          <CopyButton value={submission.text} label="Copy all" variant="button" />
        </div>
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 text-xs text-text-muted">
          <span className="inline-flex items-center gap-1.5">
            Billing <BillingBadge row={row} now={now} />
          </span>
          <span className="inline-flex items-center gap-1.5">
            Campaign <CampaignBadge row={row} />
          </span>
          <span>Signed up {formatDate(row.created_at)}</span>
        </div>

        {(row.status === "past_due" || scheduled || (row.creative_status === "need" && campaign !== "live")) && (
          <div className="space-y-2">
            {row.status === "past_due" &&
              (campaign === "live" ? (
                <Alert tone="critical" icon={adminIcons.warning} title="Billing past due. Pause this campaign until payment clears.">
                  It&apos;s still marked live. Ads must not run on an unpaid month.
                </Alert>
              ) : (
                <Alert tone="red" icon={adminIcons.warning} title="Billing past due. Pause this campaign until payment clears." />
              ))}
            {scheduled && (
              <Alert tone="amber" title={`Scheduled to cancel on ${formatDate(row.cancel_effective_at)}`} />
            )}
            {row.creative_status === "need" && campaign !== "live" && <Alert tone="amber" title="Needs a commercial" />}
          </div>
        )}
      </header>

      {/*
        Desktop: two columns. Phone and tablet: one column, ordered by what's
        needed first. The column wrappers use display: contents below lg, so
        the cards' order-* applies across both columns.
      */}
      <div className="flex flex-col gap-4 lg:grid lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)] lg:items-start lg:gap-5">
        <div className="contents lg:flex lg:flex-col lg:gap-5">
          {/* 1. Campaign */}
          <Panel className="order-1 lg:order-none">
            <PanelHeader title="Campaign" actions={<CampaignBadge row={row} />} />
            <FieldList className="border-b border-border">
              <Field label="Launched">{row.launched_at ? formatDate(row.launched_at) : <Empty>Not launched</Empty>}</Field>
            </FieldList>
            <CampaignActions
              id={row.id}
              campaign={campaign}
              billingActive={billingActive}
              launchedYmd={row.launched_at ? ymdInNewYork(row.launched_at) : null}
              launchedLabel={row.launched_at ? formatDate(row.launched_at) : null}
              today={today}
            />
          </Panel>

          {/* 2. Contact */}
          <Panel className="order-2 lg:order-none">
            <PanelHeader title={submitted.contact.title} />
            <SubmissionFieldList fields={submitted.contact.fields} />
          </Panel>

          {/* 4. Commercial */}
          <Panel className="order-4 lg:order-none">
            <PanelHeader title={submitted.commercial.title} />
            {row.creative_status === "need" && (
              <div className="border-b border-border px-4 py-3">
                <p className="inline-flex items-center gap-2 rounded-md border border-gold/40 bg-gold/10 px-2 py-1 text-xs font-bold uppercase tracking-wider text-gold">
                  {adminIcons.warning}
                  Needs creative
                </p>
              </div>
            )}
            <SubmissionFieldList fields={submitted.commercial.fields} />
          </Panel>

          {/* 6. Business */}
          <CollapsiblePanel title={submitted.business.title} summary={row.business_category} className="order-6 lg:order-none">
            <SubmissionFieldList fields={submitted.business.fields} />
          </CollapsiblePanel>

          {/* 7. Targeting */}
          <CollapsiblePanel title={submitted.targeting.title} summary={SERVICE_AREA[row.service_area_type]} className="order-7 lg:order-none">
            <SubmissionFieldList fields={submitted.targeting.fields} />
          </CollapsiblePanel>

          {/* 8. Notes from the form */}
          <CollapsiblePanel
            title={submitted.notes.title}
            summary={row.additional_notes?.trim() ? undefined : "None"}
            className="order-8 lg:order-none"
          >
            <SubmissionFieldList fields={submitted.notes.fields} />
          </CollapsiblePanel>
        </div>

        <div className="contents lg:flex lg:flex-col lg:gap-5">
          {/* 3. Plan and billing: what they chose and agreed to, then where billing stands. */}
          <Panel className="order-3 lg:order-none">
            <PanelHeader title={submitted.plan.title} actions={<BillingBadge row={row} now={now} />} />
            <SubmissionFieldList fields={submitted.plan.fields} className="border-b border-border" />
            <FieldList>
              <Field label="Paid">{row.paid_at ? formatDate(row.paid_at) : <Empty>Not paid</Empty>}</Field>
              {row.last_payment_failed_at && (
                <Field label="Last payment failed">
                  <span className={row.status === "past_due" ? "text-danger" : undefined}>{formatDate(row.last_payment_failed_at)}</span>
                </Field>
              )}
              {scheduled && (
                <Field label="Cancels">
                  <span className="text-gold">Billing stops after {formatDate(row.cancel_effective_at)}</span>
                  {row.cancel_requested_at && (
                    <span className="block text-xs text-text-muted">Notice received {formatDate(row.cancel_requested_at)}</span>
                  )}
                </Field>
              )}
              {!scheduled && row.cancel_effective_at && row.status === "canceled" && (
                <Field label="Ended">{formatDate(row.cancel_effective_at)}</Field>
              )}
              <Field label="Stripe">
                {row.stripe_customer_id || row.stripe_subscription_id ? (
                  <span className="flex flex-col gap-1">
                    {row.stripe_customer_id && (
                      <ExternalLink href={`${stripeBase}/customers/${encodeURIComponent(row.stripe_customer_id)}`}>Customer</ExternalLink>
                    )}
                    {row.stripe_subscription_id && (
                      <ExternalLink href={`${stripeBase}/subscriptions/${encodeURIComponent(row.stripe_subscription_id)}`}>
                        Subscription
                      </ExternalLink>
                    )}
                  </span>
                ) : (
                  <Empty>Not in Stripe yet</Empty>
                )}
              </Field>
            </FieldList>
            {canManageCancellation && (
              <div className="space-y-3 border-t border-border px-4 py-4">
                <CancellationActions
                  id={row.id}
                  scheduledLabel={scheduled ? formatDate(row.cancel_effective_at) : null}
                  today={today}
                />
                <p className="text-xs text-text-muted">
                  Refunds and immediate cancellations are done in Stripe
                  {row.stripe_subscription_id && (
                    <>
                      {": "}
                      <a
                        href={`${stripeBase}/subscriptions/${encodeURIComponent(row.stripe_subscription_id)}`}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="text-accent-soft hover:text-accent"
                      >
                        open the subscription
                      </a>
                    </>
                  )}
                  .
                </p>
              </div>
            )}
          </Panel>

          {/* Sold by: team, rep, how they came in, ownership history, Terms record. Read only. */}
          <SoldByPanel row={row} directory={directory} assignments={assignments} className="order-5 lg:order-none" />

          {/* 5. Notes */}
          <Panel className="order-5 lg:order-none">
            <PanelHeader title="Notes" />
            {notes ? (
              <NotesPanel
                id={row.id}
                me={session.email}
                notes={notes.map((n) => ({
                  id: n.id,
                  body: n.body,
                  author: n.author_email ?? "Unknown",
                  when: formatDateTime(n.created_at),
                }))}
              />
            ) : (
              <p className="px-4 py-6 text-sm text-danger">Couldn&apos;t load notes. Refresh to try again.</p>
            )}
          </Panel>

          {/* 9. History */}
          <CollapsiblePanel
            title="History"
            summary={activity ? `${activity.length} ${activity.length === 1 ? "entry" : "entries"}` : undefined}
            className="order-9 lg:order-none"
          >
            {activity ? <Timeline entries={activity} /> : <p className="px-4 py-6 text-sm text-danger">Couldn&apos;t load history.</p>}
          </CollapsiblePanel>
        </div>
      </div>
    </>
  );
}

function BackLink({ href }: { href: string }) {
  return (
    <Link href={href} className="-ml-1 mb-3 inline-flex min-h-9 items-center gap-1 px-1 text-sm text-text-dim hover:text-text">
      <span className="[&_svg]:size-4">{adminIcons.back}</span>
      Back to clients
    </Link>
  );
}

function Timeline({ entries }: { entries: ActivityEntry[] }) {
  if (entries.length === 0) return <p className="px-4 py-6 text-center text-sm text-text-muted">Nothing yet.</p>;
  return (
    <ol className="px-4 py-4">
      {entries.map((entry, i) => {
        const { title, detail } = describeActivity(entry);
        const last = i === entries.length - 1;
        return (
          <li key={entry.id} className="relative flex gap-3 pb-4 last:pb-0">
            {!last && <span aria-hidden className="absolute bottom-0 left-[4.5px] top-3 w-px bg-border-bright" />}
            <span
              aria-hidden
              className={`relative mt-1.5 size-2.5 shrink-0 rounded-full border-2 border-bg ${entry.actor === "stripe" ? "bg-accent" : entry.actor === "system" ? "bg-text-muted" : "bg-success"}`}
            />
            <div className="min-w-0 flex-1">
              <p className="break-words text-sm text-text">{title}</p>
              {detail && <p className="break-words text-xs text-text-dim [overflow-wrap:anywhere]">{detail}</p>}
              <p className="mt-0.5 break-words text-xs text-text-muted [overflow-wrap:anywhere]">
                {actorLabel(entry.actor)} · <time dateTime={entry.created_at}>{formatDateTime(entry.created_at)}</time>
              </p>
            </div>
          </li>
        );
      })}
    </ol>
  );
}
