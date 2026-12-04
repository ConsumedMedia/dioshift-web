import "server-only";
import { CAMPAIGN } from "@/lib/admin/status";
import { formatCents, formatCount, formatDate } from "@/lib/admin/format";
import { getPackageById } from "@/lib/packages";
import { ATTRIBUTION_SOURCE_LABELS } from "@/lib/teams/names";
import type { CampaignStatus } from "@/lib/signups";
import { getSupabaseAdmin } from "@/lib/supabase-admin";

/*
 * The per-client activity log (public.signup_activity), shown as History on
 * /admin/clients/[id]. Written by admin actions, the signup route and the
 * Stripe webhook. Each writer only logs after its own row update actually
 * changed something, so a retried request never logs twice.
 */

/** An admin's email, "system" (the site itself) or "stripe" (the webhook). */
export type ActivityActor = string;

export const ACTIVITY_ACTIONS = [
  "signup_created",
  "payment_succeeded",
  "payment_received",
  "payment_failed",
  "payment_recovered",
  "subscription_canceled",
  "campaign_status_changed",
  "marked_live",
  "launch_date_changed",
  "note_added",
  "cancellation_scheduled",
  "cancellation_undone",
  "cancellation_changed_in_stripe",
] as const;

export type ActivityAction = (typeof ACTIVITY_ACTIONS)[number];

export type ActivityDetails = Record<string, string | number | boolean | null>;

export interface ActivityEntry {
  id: string;
  signup_id: string;
  actor: string;
  action: string;
  details: ActivityDetails | null;
  created_at: string;
}

/**
 * Adds one entry to a client's history. Never throws: a failed log is
 * reported on the server console and the action that called it carries on.
 */
export async function logActivity(
  signupId: string,
  actor: ActivityActor,
  action: ActivityAction,
  details?: ActivityDetails,
): Promise<void> {
  try {
    const { error } = await getSupabaseAdmin()
      .from("signup_activity")
      .insert({ signup_id: signupId, actor, action, details: details ?? null });
    if (error) throw new Error(error.message);
  } catch (err) {
    console.error(`[activity] Could not log ${action} for signup ${signupId}:`, err);
  }
}

// ---------------------------------------------------------------------------
// Human-readable labels
// ---------------------------------------------------------------------------

const str = (value: unknown) => (typeof value === "string" ? value : "");
const campaignLabel = (value: unknown) => CAMPAIGN[str(value) as CampaignStatus]?.label ?? (str(value) || "unknown");

/** Fixed labels. Actions whose label depends on details are built in describeActivity. */
export const ACTIVITY_LABELS: Record<ActivityAction, string> = {
  signup_created: "Signed up",
  payment_succeeded: "First payment received",
  payment_received: "Payment received",
  payment_failed: "Payment failed",
  payment_recovered: "Payment recovered",
  subscription_canceled: "Subscription ended",
  campaign_status_changed: "Campaign status changed",
  marked_live: "Marked live",
  launch_date_changed: "Launch date changed",
  note_added: "Note added",
  cancellation_scheduled: "Cancellation scheduled",
  cancellation_undone: "Scheduled cancellation removed",
  cancellation_changed_in_stripe: "Cancellation changed in Stripe",
};

/** A title and an optional second line for one history entry. */
export function describeActivity(entry: Pick<ActivityEntry, "action" | "details">): { title: string; detail?: string } {
  const d = entry.details ?? {};
  const action = entry.action as ActivityAction;

  switch (action) {
    case "signup_created": {
      const pkg = getPackageById(str(d.package));
      const parts = [
        pkg ? `${pkg.label}, ${formatCount(pkg.impressions)} impressions` : str(d.package),
        typeof d.price_cents === "number" && `${formatCents(d.price_cents)} / month`,
        str(d.source) && str(d.source) !== "house" && `Came in by: ${ATTRIBUTION_SOURCE_LABELS[str(d.source)] ?? str(d.source)}`,
      ];
      return { title: ACTIVITY_LABELS.signup_created, detail: parts.filter(Boolean).join(", ") || undefined };
    }
    case "payment_succeeded":
    case "payment_received":
    case "payment_failed":
    case "payment_recovered":
      return {
        title: ACTIVITY_LABELS[action],
        detail: typeof d.amount_cents === "number" ? formatCents(d.amount_cents) : undefined,
      };
    case "subscription_canceled":
      return {
        title: ACTIVITY_LABELS.subscription_canceled,
        detail: d.campaign_from ? `Campaign moved from ${campaignLabel(d.campaign_from)} to Ended` : undefined,
      };
    case "campaign_status_changed":
      return { title: `Campaign status changed from ${campaignLabel(d.from)} to ${campaignLabel(d.to)}` };
    case "marked_live":
      return { title: ACTIVITY_LABELS.marked_live, detail: d.launched_at ? `Launch date ${formatDate(str(d.launched_at))}` : undefined };
    case "launch_date_changed":
      return {
        title: d.to ? `Launch date changed to ${formatDate(str(d.to))}` : ACTIVITY_LABELS.launch_date_changed,
        detail: d.from ? `Was ${formatDate(str(d.from))}` : undefined,
      };
    case "cancellation_scheduled": {
      const parts = [d.notice_date && `Notice received ${formatDate(`${str(d.notice_date)}T12:00:00Z`)}`, str(d.reason) && `Reason: ${str(d.reason)}`];
      return {
        title: d.effective_at ? `Cancellation scheduled for ${formatDate(str(d.effective_at))}` : ACTIVITY_LABELS.cancellation_scheduled,
        detail: parts.filter(Boolean).join(". ") || undefined,
      };
    }
    case "cancellation_changed_in_stripe":
      return {
        title: ACTIVITY_LABELS.cancellation_changed_in_stripe,
        detail: d.effective_at ? `Now cancels on ${formatDate(str(d.effective_at))}` : "No longer scheduled to cancel",
      };
    case "note_added":
    case "cancellation_undone":
      return { title: ACTIVITY_LABELS[action] };
    default:
      // An action from a newer version of the code: show the raw key.
      return { title: entry.action.replace(/_/g, " ") };
  }
}

/** "Stripe", "System" or the admin's email. */
export function actorLabel(actor: string): string {
  if (actor === "stripe") return "Stripe";
  if (actor === "system") return "System";
  return actor;
}
