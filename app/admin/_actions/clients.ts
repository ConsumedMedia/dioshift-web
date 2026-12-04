"use server";

import { refresh } from "next/cache";
import { after } from "next/server";
import { z } from "zod";
import { logActivity } from "@/lib/admin/activity";
import { requireAdmin } from "@/lib/admin/auth";
import {
  adminIdempotencyKey,
  cancellationOf,
  periodEndOf,
  stripeErrorMessage,
} from "@/lib/admin/cancellation";
import { formatDate, isYmd, startOfDayInNewYork, todayInNewYork, ymdInNewYork } from "@/lib/admin/format";
import {
  BILLING_NOT_ACTIVE,
  CAMPAIGN,
  CAMPAIGN_STATUSES,
  NOTE_MAX_LENGTH,
  campaignStatus,
  requiresActiveBilling,
} from "@/lib/admin/status";
import { notifyClientOwner } from "@/lib/emails/rep-notify";
import { buildRepCancellationScheduledEmail } from "@/lib/emails/reps";
import { getSignup, type CampaignStatus, type SignupRow } from "@/lib/signups";
import { getStripe, isOurs } from "@/lib/stripe";
import { getSupabaseAdmin } from "@/lib/supabase-admin";

/*
 * Actions on one client (/admin/clients/[id]). Every action:
 * - calls requireAdmin() first (signed out or not an admin: redirect to
 *   /admin/login, nothing runs),
 * - validates its input with zod,
 * - re-reads the row and checks the rules on the server, never trusting the page,
 * - updates conditionally, so a double submit or a race changes and logs once.
 *
 * Rule: the client pays first. 'ready' and 'live' need billing 'active'.
 */

export type ClientActionState =
  | { status: "idle" }
  | { status: "ok"; message: string }
  | { status: "error"; message: string };

const ok = (message: string): ClientActionState => ({ status: "ok", message });
const fail = (message: string): ClientActionState => ({ status: "error", message });

const NOT_FOUND = "This client wasn't found. Refresh the page.";
const SOMETHING_WRONG = "Something went wrong saving this. Nothing was changed. Please try again.";
const CHANGED_UNDERNEATH = "Nothing was saved because this client just changed. Refresh the page and try again.";

const id = z.uuid();
const ymd = z.string().trim().refine(isYmd, "Pick a valid date.");
const nonce = z.uuid();

/** A validation error's first message, or a generic one. */
function firstIssue(error: z.ZodError, fallback = "Check the form and try again."): string {
  return error.issues[0]?.message ?? fallback;
}

/** "Today" becomes right now; an earlier date becomes midnight that day in New York. */
function instantFor(date: string, now: Date): string {
  return date === todayInNewYork(now) ? now.toISOString() : startOfDayInNewYork(date).toISOString();
}

async function loadRow(signupId: string): Promise<SignupRow | null | "error"> {
  try {
    return await getSignup(signupId);
  } catch (err) {
    console.error(`[admin] Could not load signup ${signupId}:`, err);
    return "error";
  }
}

// ---------------------------------------------------------------------------
// Campaign status
// ---------------------------------------------------------------------------

const statusSchema = z.object({
  id,
  status: z.enum(CAMPAIGN_STATUSES as [CampaignStatus, ...CampaignStatus[]], { error: "Pick a campaign status." }),
});

export async function setCampaignStatus(_prev: ClientActionState, formData: FormData): Promise<ClientActionState> {
  const session = await requireAdmin();
  const parsed = statusSchema.safeParse({ id: formData.get("id"), status: formData.get("status") });
  if (!parsed.success) return fail(firstIssue(parsed.error));
  const { id: signupId, status: to } = parsed.data;

  const row = await loadRow(signupId);
  if (row === "error") return fail(SOMETHING_WRONG);
  if (!row) return fail(NOT_FOUND);

  const from = campaignStatus(row);
  if (from === to) return ok(`Already ${CAMPAIGN[to].label}.`);
  if (requiresActiveBilling(to) && row.status !== "active") return fail(BILLING_NOT_ACTIVE);

  const now = new Date();
  const changes: Partial<SignupRow> = { campaign_status: to };
  if (to === "live" && !row.launched_at) changes.launched_at = now.toISOString();

  let query = getSupabaseAdmin()
    .from("streaming_signups")
    .update(changes)
    .eq("id", row.id)
    .eq("campaign_status", row.campaign_status);
  // Checked again in the update itself, in case billing changed a moment ago.
  if (requiresActiveBilling(to)) query = query.eq("status", "active");
  const { data, error } = await query.select("id");
  if (error) {
    console.error(`[admin] Could not change campaign status for ${row.id}:`, error.message);
    return fail(SOMETHING_WRONG);
  }
  if (!data?.length) return fail(CHANGED_UNDERNEATH);

  await logActivity(row.id, session.email, "campaign_status_changed", { from, to });
  refresh();
  return ok(`Campaign is now ${CAMPAIGN[to].label}.`);
}

// ---------------------------------------------------------------------------
// Mark as live, and edit the launch date
// ---------------------------------------------------------------------------

const markLiveSchema = z.object({ id, date: ymd.optional() });

export async function markLive(_prev: ClientActionState, formData: FormData): Promise<ClientActionState> {
  const session = await requireAdmin();
  const parsed = markLiveSchema.safeParse({ id: formData.get("id"), date: formData.get("date") || undefined });
  if (!parsed.success) return fail(firstIssue(parsed.error));
  const { id: signupId, date } = parsed.data;

  const now = new Date();
  if (date && date > todayInNewYork(now)) return fail("The launch date can't be in the future.");

  const row = await loadRow(signupId);
  if (row === "error") return fail(SOMETHING_WRONG);
  if (!row) return fail(NOT_FOUND);
  if (row.status !== "active") return fail(BILLING_NOT_ACTIVE);
  const from = campaignStatus(row);
  if (from === "live") return ok("Already live.");

  // An existing launch date is kept. Change it with "Edit launch date".
  const launchedAt = row.launched_at ?? (date ? instantFor(date, now) : now.toISOString());

  let query = getSupabaseAdmin()
    .from("streaming_signups")
    .update({ campaign_status: "live", launched_at: launchedAt })
    .eq("id", row.id)
    .eq("status", "active")
    .eq("campaign_status", row.campaign_status);
  query = row.launched_at ? query.eq("launched_at", row.launched_at) : query.is("launched_at", null);
  const { data, error } = await query.select("id");
  if (error) {
    console.error(`[admin] Could not mark ${row.id} live:`, error.message);
    return fail(SOMETHING_WRONG);
  }
  if (!data?.length) return fail(CHANGED_UNDERNEATH);

  await logActivity(row.id, session.email, "marked_live", { from, launched_at: launchedAt });
  refresh();
  return ok(`Marked live. Launch date ${formatDate(launchedAt)}.`);
}

const launchDateSchema = z.object({ id, date: ymd });

export async function editLaunchDate(_prev: ClientActionState, formData: FormData): Promise<ClientActionState> {
  const session = await requireAdmin();
  const parsed = launchDateSchema.safeParse({ id: formData.get("id"), date: formData.get("date") });
  if (!parsed.success) return fail(firstIssue(parsed.error));
  const { id: signupId, date } = parsed.data;

  const now = new Date();
  if (date > todayInNewYork(now)) return fail("The launch date can't be in the future.");

  const row = await loadRow(signupId);
  if (row === "error") return fail(SOMETHING_WRONG);
  if (!row) return fail(NOT_FOUND);
  if (!row.launched_at) return fail("This campaign hasn't launched yet. Use Mark as live.");
  if (ymdInNewYork(row.launched_at) === date) return ok("The launch date is unchanged.");

  const launchedAt = instantFor(date, now);
  const { data, error } = await getSupabaseAdmin()
    .from("streaming_signups")
    .update({ launched_at: launchedAt })
    .eq("id", row.id)
    .eq("launched_at", row.launched_at)
    .select("id");
  if (error) {
    console.error(`[admin] Could not change the launch date for ${row.id}:`, error.message);
    return fail(SOMETHING_WRONG);
  }
  if (!data?.length) return fail(CHANGED_UNDERNEATH);

  await logActivity(row.id, session.email, "launch_date_changed", { from: row.launched_at, to: launchedAt });
  refresh();
  return ok(`Launch date set to ${formatDate(launchedAt)}.`);
}

// ---------------------------------------------------------------------------
// Notes
// ---------------------------------------------------------------------------

const noteSchema = z.object({
  id,
  body: z
    .string()
    .trim()
    .min(1, "Write a note first.")
    .max(NOTE_MAX_LENGTH, `Notes can be up to ${NOTE_MAX_LENGTH.toLocaleString("en-US")} characters.`),
});

export async function addNote(_prev: ClientActionState, formData: FormData): Promise<ClientActionState> {
  const session = await requireAdmin();
  const parsed = noteSchema.safeParse({ id: formData.get("id"), body: formData.get("body") ?? "" });
  if (!parsed.success) return fail(firstIssue(parsed.error));

  const row = await loadRow(parsed.data.id);
  if (row === "error") return fail(SOMETHING_WRONG);
  if (!row) return fail(NOT_FOUND);

  const { data, error } = await getSupabaseAdmin()
    .from("signup_notes")
    .insert({ signup_id: row.id, author_email: session.email, body: parsed.data.body })
    .select("id")
    .single();
  if (error || !data) {
    console.error(`[admin] Could not save a note for ${row.id}:`, error?.message);
    return fail("Your note wasn't saved. Please try again.");
  }

  // The note text stays in signup_notes only.
  await logActivity(row.id, session.email, "note_added", { note_id: (data as { id: string }).id });
  refresh();
  return ok("Note saved.");
}

// ---------------------------------------------------------------------------
// Scheduled cancellation
//
// The admin only ever sets or clears cancel_at_period_end. Stripe ends the
// subscription on the date and customer.subscription.deleted marks the row
// canceled. Refunds and immediate cancellations happen in Stripe itself.
// ---------------------------------------------------------------------------

function canSchedule(row: SignupRow): string | null {
  if (row.status !== "active" && row.status !== "past_due") return "Only clients with active or past due billing can be scheduled to cancel.";
  if (!row.stripe_subscription_id) return "This client has no Stripe subscription.";
  return null;
}

function isScheduled(row: SignupRow, now: Date): boolean {
  return Boolean(row.cancel_effective_at && new Date(row.cancel_effective_at).getTime() > now.getTime());
}

export type CancellationPreview = { ok: true; periodEnd: string; label: string } | { ok: false; error: string };

/** For the confirm step: the date billing would stop, read live from Stripe. Changes nothing. */
export async function previewCancellation(signupId: string): Promise<CancellationPreview> {
  await requireAdmin();
  const parsed = id.safeParse(signupId);
  if (!parsed.success) return { ok: false, error: NOT_FOUND };

  const row = await loadRow(parsed.data);
  if (row === "error") return { ok: false, error: SOMETHING_WRONG };
  if (!row) return { ok: false, error: NOT_FOUND };
  const blocked = canSchedule(row);
  if (blocked) return { ok: false, error: blocked };
  if (isScheduled(row, new Date())) return { ok: false, error: "A cancellation is already scheduled. Refresh the page." };

  let subscription;
  try {
    subscription = await getStripe().subscriptions.retrieve(row.stripe_subscription_id!);
  } catch (err) {
    console.error(`[admin] Could not load subscription ${row.stripe_subscription_id}:`, err);
    return { ok: false, error: stripeErrorMessage(err).replace(" Nothing was changed.", "") };
  }
  if (!isOurs(subscription.metadata)) return { ok: false, error: "That Stripe subscription doesn't belong to this site." };
  if (subscription.status === "canceled") return { ok: false, error: "This subscription has already ended in Stripe." };
  const existing = cancellationOf(subscription);
  if (existing.scheduled) {
    return {
      ok: false,
      error: `Stripe already has this subscription ending on ${formatDate(existing.effectiveAt)}. Refresh the page in a moment.`,
    };
  }

  const periodEnd = periodEndOf(subscription);
  if (!periodEnd) return { ok: false, error: "Stripe didn't return a billing period for this subscription." };
  return { ok: true, periodEnd: periodEnd.toISOString(), label: formatDate(periodEnd) };
}

const scheduleSchema = z.object({
  id,
  nonce,
  noticeDate: ymd,
  reason: z.string().trim().max(500, "Keep the reason under 500 characters.").optional(),
});

export async function scheduleCancellation(_prev: ClientActionState, formData: FormData): Promise<ClientActionState> {
  const session = await requireAdmin();
  const parsed = scheduleSchema.safeParse({
    id: formData.get("id"),
    nonce: formData.get("nonce"),
    noticeDate: formData.get("noticeDate"),
    reason: formData.get("reason") || undefined,
  });
  if (!parsed.success) return fail(firstIssue(parsed.error));
  const { id: signupId, noticeDate, reason } = parsed.data;

  const now = new Date();
  if (noticeDate > todayInNewYork(now)) return fail("The notice date can't be in the future.");

  const row = await loadRow(signupId);
  if (row === "error") return fail(SOMETHING_WRONG);
  if (!row) return fail(NOT_FOUND);
  const blocked = canSchedule(row);
  if (blocked) return fail(blocked);
  if (isScheduled(row, now)) return fail("A cancellation is already scheduled. Refresh the page.");

  let subscription;
  try {
    subscription = await getStripe().subscriptions.update(
      row.stripe_subscription_id!,
      { cancel_at_period_end: true },
      { idempotencyKey: adminIdempotencyKey("cancel", row.id, parsed.data.nonce) },
    );
  } catch (err) {
    console.error(`[admin] Stripe refused to schedule cancellation for ${row.id}:`, err);
    return fail(stripeErrorMessage(err));
  }

  const effectiveAt = (cancellationOf(subscription).effectiveAt ?? periodEndOf(subscription))?.toISOString() ?? null;
  const requestedAt = instantFor(noticeDate, now);

  await logActivity(row.id, session.email, "cancellation_scheduled", {
    effective_at: effectiveAt,
    notice_date: noticeDate,
    reason: reason ?? null,
  });

  // Email 7 to the client's rep and team admins, after the response. Never blocks or fails the action.
  if (row.team_id && effectiveAt) {
    const endsAt = effectiveAt;
    after(() =>
      notifyClientOwner(row, (client, portalUrl) => buildRepCancellationScheduledEmail(client, endsAt, portalUrl), "cancellation scheduled"),
    );
  }

  const { error } = await getSupabaseAdmin()
    .from("streaming_signups")
    .update({ cancel_requested_at: requestedAt, cancel_effective_at: effectiveAt })
    .eq("id", row.id);
  refresh();
  if (error) {
    console.error(`[admin] Stripe will cancel ${row.id}, but saving the dates failed:`, error.message);
    return fail(
      `Stripe is set to stop billing after ${formatDate(effectiveAt)}, but saving that here failed. ` +
        "Refresh in a minute: the Stripe webhook fills it in.",
    );
  }
  return ok(`Cancellation scheduled. Billing stops after ${formatDate(effectiveAt)}.`);
}

const undoSchema = z.object({ id, nonce });

export async function undoCancellation(_prev: ClientActionState, formData: FormData): Promise<ClientActionState> {
  const session = await requireAdmin();
  const parsed = undoSchema.safeParse({ id: formData.get("id"), nonce: formData.get("nonce") });
  if (!parsed.success) return fail(firstIssue(parsed.error));

  const row = await loadRow(parsed.data.id);
  if (row === "error") return fail(SOMETHING_WRONG);
  if (!row) return fail(NOT_FOUND);
  if (!row.cancel_effective_at && !row.cancel_requested_at) return ok("No cancellation is scheduled.");
  if (row.status === "canceled") return fail("This subscription has already ended. Undo isn't possible here.");
  if (!row.stripe_subscription_id) return fail("This client has no Stripe subscription.");

  const stripe = getStripe();
  let subscription;
  try {
    const current = await stripe.subscriptions.retrieve(row.stripe_subscription_id);
    // A date set in the Stripe Dashboard (cancel_at) is cleared differently.
    const params = !current.cancel_at_period_end && current.cancel_at ? { cancel_at: "" as const } : { cancel_at_period_end: false };
    subscription = await stripe.subscriptions.update(row.stripe_subscription_id, params, {
      idempotencyKey: adminIdempotencyKey("uncancel", row.id, parsed.data.nonce),
    });
  } catch (err) {
    console.error(`[admin] Stripe refused to undo the cancellation for ${row.id}:`, err);
    return fail(stripeErrorMessage(err));
  }
  if (cancellationOf(subscription).scheduled) {
    return fail("Stripe still shows this subscription ending. Check it in Stripe.");
  }

  await logActivity(row.id, session.email, "cancellation_undone", { was: row.cancel_effective_at });

  const { error } = await getSupabaseAdmin()
    .from("streaming_signups")
    .update({ cancel_requested_at: null, cancel_effective_at: null })
    .eq("id", row.id);
  refresh();
  if (error) {
    console.error(`[admin] Stripe cancellation removed for ${row.id}, but clearing the dates failed:`, error.message);
    return fail("Stripe will keep billing, but saving that here failed. Refresh in a minute: the Stripe webhook fills it in.");
  }
  return ok("Scheduled cancellation removed. Billing continues as normal.");
}
