import Stripe from "stripe";
import { logActivity } from "@/lib/admin/activity";
import { cancellationOf, isAdminRequest, sameInstant } from "@/lib/admin/cancellation";
import { notifyClientOwner } from "@/lib/emails/rep-notify";
import {
  buildClientPaidEmail,
  buildRepCanceledEmail,
  buildRepPaymentFailedEmail,
  buildRepPaymentRecoveredEmail,
} from "@/lib/emails/reps";
import {
  sendPaymentFailedEmails,
  sendPaymentRecoveredEmails,
  sendSignupEmails,
  sendSubscriptionCanceledNotice,
  type ClientPartner,
} from "@/lib/emails/signup";
import { ourInvoice, recordPayment, type InvoiceRef } from "@/lib/payments";
import { getSignup, isSignupId, type SignupRow, type SignupStatus } from "@/lib/signups";
import { idOf, isOurs } from "@/lib/stripe";
import { eventMatchesMode, stripeKeyMode, type StripeMode } from "@/lib/stripe-mode";
import { getSupabaseAdmin } from "@/lib/supabase-admin";
import { loadOwnerSafely, ownerSoldBy, type Owner } from "@/lib/teams/owners";

/*
 * Stripe webhook for streaming TV signups.
 *
 * This Stripe account is shared with another app that has its own webhook,
 * so every event whose object doesn't carry metadata.source ===
 * "streaming_signup" is acknowledged with a 200 and otherwise ignored.
 *
 * Not rate limited: Stripe must always be able to reach it.
 *
 * Idempotency: every handler updates conditionally and only logs history or
 * sends email when its update actually changed a row, so Stripe retries and
 * duplicate deliveries never create a second history entry. Payment records
 * (signup_payments) are idempotent on the invoice id.
 *
 * Mode guard: an event whose livemode doesn't match STRIPE_SECRET_KEY (a test
 * event reaching production, or the reverse) is logged and ignored.
 *
 * Teams and reps: the software only reads Stripe. Rep emails go out after
 * Dioshift's own emails, each in its own try/catch, and never cause a retry.
 */

const ok = () => Response.json({ received: true });

export async function POST(request: Request) {
  const secret = process.env.STRIPE_WEBHOOK_SECRET?.trim();
  if (!secret) {
    console.error(
      "[stripe-webhook] Missing environment variable: STRIPE_WEBHOOK_SECRET. " +
        "Add it to .env.local (see .env.example) and restart the server.",
    );
    return Response.json({ error: "Webhook not configured." }, { status: 500 });
  }

  const signature = request.headers.get("stripe-signature");
  // The signature covers the exact bytes Stripe sent, so read the raw body.
  const payload = await request.text();
  if (!signature) return Response.json({ error: "Missing signature." }, { status: 400 });

  let event: Stripe.Event;
  try {
    event = Stripe.webhooks.constructEvent(payload, signature, secret);
  } catch (err) {
    console.warn("[stripe-webhook] Rejected an event with a bad signature:", (err as Error).message);
    return Response.json({ error: "Invalid signature." }, { status: 400 });
  }

  // Mode guard: never let a test event touch live data, or the reverse.
  const keyMode = stripeKeyMode(process.env.STRIPE_SECRET_KEY);
  if (!keyMode) {
    console.error(
      "[stripe-webhook] STRIPE_SECRET_KEY is missing or isn't an sk_/rk_ live or test key, so the event's mode can't be checked. " +
        `Not processing ${event.type} (${event.id}). Set it in .env.local (see .env.example).`,
    );
    return Response.json({ error: "Webhook not configured." }, { status: 500 });
  }
  if (!eventMatchesMode(event.livemode, keyMode)) {
    console.warn(
      `[stripe-webhook] Mode mismatch: ignored ${event.livemode ? "live" : "test"} mode event ${event.id} (${event.type}) ` +
        `because STRIPE_SECRET_KEY is a ${keyMode} key.`,
    );
    return ok();
  }

  try {
    switch (event.type) {
      case "checkout.session.completed":
      case "checkout.session.async_payment_succeeded":
        await onCheckoutPaid(event.data.object, event.id);
        break;
      case "customer.subscription.deleted":
        await onSubscriptionDeleted(event.data.object);
        break;
      case "customer.subscription.updated":
        await onSubscriptionUpdated(event);
        break;
      case "invoice.payment_failed":
        await onPaymentFailed(event.data.object);
        break;
      case "invoice.paid":
        await onInvoicePaid(event.data.object, keyMode);
        break;
      default:
        break;
    }
  } catch (err) {
    // Our own processing failed (database, etc). 500 makes Stripe retry.
    console.error(`[stripe-webhook] Failed to process ${event.type} (${event.id}):`, err);
    return Response.json({ error: "Processing failed." }, { status: 500 });
  }

  return ok();
}

/**
 * Marks the signup active and sends the two signup emails.
 *
 * Idempotent: the update only matches a row that is still 'pending_payment',
 * so a retried or duplicate event changes nothing and sends nothing.
 */
async function onCheckoutPaid(session: Stripe.Checkout.Session, eventId: string) {
  if (!isOurs(session.metadata)) return;
  if (session.mode !== "subscription") return;
  // Delayed payment methods complete as "unpaid", then send
  // checkout.session.async_payment_succeeded once the money arrives.
  if (session.payment_status === "unpaid") return;

  const signupId = session.metadata?.signup_id ?? session.client_reference_id;
  if (!isSignupId(signupId)) {
    console.error(`[stripe-webhook] Session ${session.id} (${eventId}) has no valid signup_id. Nothing updated.`);
    return;
  }

  const customerId = idOf(session.customer);
  const subscriptionId = idOf(session.subscription);

  const { data, error } = await getSupabaseAdmin()
    .from("streaming_signups")
    .update({
      status: "active",
      stripe_customer_id: customerId,
      stripe_subscription_id: subscriptionId,
      stripe_checkout_session_id: session.id,
      paid_at: new Date().toISOString(),
    })
    .eq("id", signupId)
    .eq("status", "pending_payment")
    .select("*");
  if (error) throw new Error(`Could not activate signup ${signupId}: ${error.message}`);

  const row = (data as SignupRow[] | null)?.[0];
  if (row) {
    await logActivity(row.id, "stripe", "payment_succeeded", { amount_cents: session.amount_total ?? null });
  }
  if (!row) {
    // Already active (a Stripe retry) or the row is gone. Check for the one
    // case that needs a human: a second, different subscription for one signup.
    const existing = await getSignup(signupId);
    if (!existing) {
      console.error(`[stripe-webhook] Session ${session.id} paid for signup ${signupId}, but that row doesn't exist.`);
    } else if (subscriptionId && existing.stripe_subscription_id && existing.stripe_subscription_id !== subscriptionId) {
      console.error(
        `[stripe-webhook] POSSIBLE DOUBLE CHARGE: signup ${signupId} is already on subscription ` +
          `${existing.stripe_subscription_id}, but session ${session.id} created ${subscriptionId}. Check Stripe.`,
      );
    }
    return;
  }

  const owner = await loadOwnerSafely(row.team_id, row.rep_id, `signup ${row.id}`);
  try {
    await sendSignupEmails(row, { partner: clientPartner(owner), soldBy: ownerSoldBy(owner, row.team_id) });
  } catch (err) {
    // The row is already active, so a Stripe retry would skip the emails
    // anyway. Log loudly instead of returning 500.
    console.error(`[stripe-webhook] Signup ${row.id} is active, but sending its emails failed:`, err);
  }
  // Email 4 to the rep and team admins. Never throws.
  await notifyClientOwner(row, buildClientPaidEmail, "signed up and paid", owner);
}

/** The team and rep named in the client's confirmation email, or null for House or a team that's off. */
function clientPartner(owner: Owner | null): ClientPartner | null {
  if (!owner || !owner.team.active) return null;
  const rep = owner.rep?.active ? owner.rep : null;
  return {
    teamName: owner.team.name,
    rep: rep ? { name: rep.displayName, email: rep.email, phone: rep.phone } : null,
  };
}

/** The signup on one of our subscriptions, matched by subscription id (and signup id when the metadata has one). */
async function signupForSubscription(subscription: Stripe.Subscription): Promise<SignupRow | null> {
  let query = getSupabaseAdmin().from("streaming_signups").select("*").eq("stripe_subscription_id", subscription.id);
  const signupId = subscription.metadata.signup_id;
  if (isSignupId(signupId)) query = query.eq("id", signupId);
  const { data, error } = await query.limit(1);
  if (error) throw new Error(`Could not look up signup for ${subscription.id}: ${error.message}`);
  return (data as SignupRow[] | null)?.[0] ?? null;
}

/**
 * Subscription ended (on its scheduled date, in the dashboard or after
 * failed payments). Billing becomes 'canceled' and the campaign 'ended'.
 * Matches any status except 'canceled', so it works from 'active' and 'past_due'.
 */
async function onSubscriptionDeleted(subscription: Stripe.Subscription) {
  if (!isOurs(subscription.metadata)) return;

  // Read first only to record what the campaign was; the update below is
  // what decides whether anything changed.
  const before = await signupForSubscription(subscription);
  if (!before || before.status === "canceled") return;

  // cancel_effective_at becomes the actual end, so a cancellation that was
  // scheduled for later (then ended early in Stripe) never shows as upcoming.
  const endedAt = new Date((subscription.ended_at ?? subscription.canceled_at ?? Math.floor(Date.now() / 1000)) * 1000).toISOString();
  const { data, error } = await getSupabaseAdmin()
    .from("streaming_signups")
    .update({ status: "canceled", campaign_status: "ended", cancel_effective_at: endedAt })
    .eq("id", before.id)
    .eq("stripe_subscription_id", subscription.id)
    .neq("status", "canceled")
    .select("*");
  if (error) throw new Error(`Could not cancel signup for ${subscription.id}: ${error.message}`);

  const row = (data as SignupRow[] | null)?.[0];
  // Nothing changed: already canceled (a retry or a duplicate delivery).
  if (!row) return;

  await logActivity(row.id, "stripe", "subscription_canceled", {
    campaign_from: before.campaign_status !== "ended" ? before.campaign_status : null,
  });

  const owner = await loadOwnerSafely(row.team_id, row.rep_id, `signup ${row.id}`);
  try {
    await sendSubscriptionCanceledNotice({
      signup: row,
      businessName: row.business_name,
      customerId: idOf(subscription.customer),
      subscriptionId: subscription.id,
      canceledAt: subscription.canceled_at ? new Date(subscription.canceled_at * 1000) : new Date(),
      soldBy: ownerSoldBy(owner, row.team_id),
    });
  } catch (err) {
    console.error(`[stripe-webhook] Signup ${row.id} is canceled, but the admin notice failed:`, err);
  }
  // Email 8 to the rep and team admins. Never throws.
  await notifyClientOwner(row, buildRepCanceledEmail, "client canceled", owner);
}

/**
 * Keeps a scheduled cancellation in sync when it's changed directly in
 * Stripe (set, moved or removed). Every other kind of subscription update is
 * ignored.
 *
 * Changes the admin made itself arrive here too. Those carry our idempotency
 * key: the row is still synced (in case the admin's own save failed) but not
 * logged, because the admin action already logged it.
 */
async function onSubscriptionUpdated(event: Stripe.CustomerSubscriptionUpdatedEvent) {
  const subscription = event.data.object;
  if (!isOurs(subscription.metadata)) return;
  const previous = event.data.previous_attributes ?? {};
  if (!("cancel_at_period_end" in previous) && !("cancel_at" in previous)) return;

  const row = await signupForSubscription(subscription);
  if (!row || row.status === "canceled") return;

  const { scheduled, effectiveAt } = cancellationOf(subscription);
  const target = scheduled ? (effectiveAt?.toISOString() ?? null) : null;
  // Compare with the row: a retry, or the admin's own change, matches already.
  if (sameInstant(row.cancel_effective_at, target)) return;

  const changes = {
    cancel_effective_at: target,
    cancel_requested_at: target ? (row.cancel_requested_at ?? new Date().toISOString()) : null,
  };
  // Only if the row is exactly as we read it, so two deliveries can't both apply.
  const { data, error } = await getSupabaseAdmin()
    .from("streaming_signups")
    .update(changes)
    .eq("id", row.id)
    .eq("updated_at", row.updated_at)
    .select("id");
  if (error) throw new Error(`Could not sync cancellation for ${subscription.id}: ${error.message}`);
  if (!data?.length) {
    // Changed underneath us. Fail so Stripe retries and we compare again.
    throw new Error(`Signup ${row.id} changed while syncing ${subscription.id}'s cancellation. Retrying.`);
  }

  if (!isAdminRequest(event)) {
    await logActivity(row.id, "stripe", "cancellation_changed_in_stripe", { scheduled, effective_at: target });
  }
}

// ---------------------------------------------------------------------------
// Failed and recovered renewals
//
// Rule: the client pays first. No ads run on an unpaid month.
//   invoice.payment_failed: active -> past_due (pause), emails once.
//   invoice.paid:           past_due -> active (resume), emails once.
// Both updates are conditional on the current status, so a retried or
// repeated event changes nothing and sends nothing.
// ---------------------------------------------------------------------------

/**
 * Moves the signup for this subscription from one status to another.
 * Returns the updated row, or null when no row was in the `from` status.
 */
async function moveStatus(
  ref: InvoiceRef,
  from: SignupStatus,
  changes: { status: SignupStatus } & Partial<SignupRow>,
): Promise<SignupRow | null> {
  let query = getSupabaseAdmin()
    .from("streaming_signups")
    .update(changes)
    .eq("stripe_subscription_id", ref.subscriptionId)
    .eq("status", from);
  if (ref.signupId) query = query.eq("id", ref.signupId);

  const { data, error } = await query.select("*");
  if (error) {
    throw new Error(`Could not move signup for ${ref.subscriptionId} from ${from} to ${changes.status}: ${error.message}`);
  }
  return (data as SignupRow[] | null)?.[0] ?? null;
}

/** Current status of the signup on a subscription, for logging. */
async function currentStatus(subscriptionId: string): Promise<{ id: string; status: string } | null> {
  const { data, error } = await getSupabaseAdmin()
    .from("streaming_signups")
    .select("id, status")
    .eq("stripe_subscription_id", subscriptionId)
    .limit(1);
  if (error) throw new Error(`Could not look up signup for ${subscriptionId}: ${error.message}`);
  return (data as Array<{ id: string; status: string }> | null)?.[0] ?? null;
}

/** A charge failed. On the first failure: pause (past_due) and email the client and admins. */
async function onPaymentFailed(invoice: Stripe.Invoice) {
  const ref = ourInvoice(invoice);
  if (!ref) return;

  const row = await moveStatus(ref, "active", {
    status: "past_due",
    last_payment_failed_at: new Date().toISOString(),
  });

  if (row) {
    await logActivity(row.id, "stripe", "payment_failed", { amount_cents: invoice.amount_due, invoice_id: invoice.id ?? null });
  }
  if (!row) {
    // Not a first failure on an active plan: a later retry on a past_due row,
    // a failed first payment during checkout, or a canceled plan. Log only.
    const current = await currentStatus(ref.subscriptionId);
    console.warn(
      current
        ? `[stripe-webhook] Payment failed for signup ${current.id} (status ${current.status}, ` +
            `invoice ${invoice.id}, attempt ${invoice.attempt_count}). No change, no emails.`
        : `[stripe-webhook] Payment failed for subscription ${ref.subscriptionId} (invoice ${invoice.id}), ` +
            "but no signup has that subscription. No change, no emails.",
    );
    return;
  }

  const owner = await loadOwnerSafely(row.team_id, row.rep_id, `signup ${row.id}`);
  try {
    await sendPaymentFailedEmails(
      row,
      {
        invoiceId: invoice.id ?? null,
        amountCents: invoice.amount_due,
        hostedInvoiceUrl: invoice.hosted_invoice_url ?? null,
        attemptCount: invoice.attempt_count,
        nextAttempt: invoice.next_payment_attempt ? new Date(invoice.next_payment_attempt * 1000) : null,
      },
      ownerSoldBy(owner, row.team_id),
    );
  } catch (err) {
    // The row is already past_due, so a Stripe retry would skip the emails.
    // Log loudly instead of returning 500.
    console.error(
      `[stripe-webhook] ACTION NEEDED: signup ${row.id} (${row.business_name}) is now past_due and its campaign ` +
        "must be paused, but sending the payment failed emails failed:",
      err,
    );
  }
  // Email 5 to the rep and team admins. Never throws.
  await notifyClientOwner(row, buildRepPaymentFailedEmail, "payment failed", owner);
}

/**
 * An invoice was paid. Every paid invoice (first payment and renewals) gets
 * a payment record first. Then, if it settles a past_due plan: resume
 * (active) and email the client, the admins, and the rep.
 * Normal renewals send no email (the monthly summary comes in stage 5).
 */
async function onInvoicePaid(invoice: Stripe.Invoice, keyMode: StripeMode) {
  const ref = ourInvoice(invoice);
  if (!ref) return;

  // Throws on database errors, so Stripe retries. Idempotent on the invoice id.
  const recorded = await recordPayment(invoice, { keyMode });
  if (!recorded.recorded && recorded.reason !== "duplicate" && recorded.reason !== "nothing_paid") {
    console.warn(`[stripe-webhook] Invoice ${invoice.id} paid but not recorded: ${recorded.reason}.`);
  }

  // The first invoice is handled by checkout.session.completed.
  if (invoice.billing_reason === "subscription_create") return;

  const row = await moveStatus(ref, "past_due", { status: "active" });
  // Normal renewal on an active plan (or a repeat of this event): nothing to do.
  if (!row) return;

  await logActivity(row.id, "stripe", "payment_recovered", { amount_cents: invoice.amount_paid, invoice_id: invoice.id ?? null });

  const owner = await loadOwnerSafely(row.team_id, row.rep_id, `signup ${row.id}`);
  try {
    await sendPaymentRecoveredEmails(
      row,
      {
        invoiceId: invoice.id ?? null,
        amountCents: invoice.amount_paid,
        hostedInvoiceUrl: invoice.hosted_invoice_url ?? null,
      },
      ownerSoldBy(owner, row.team_id),
    );
  } catch (err) {
    console.error(
      `[stripe-webhook] ACTION NEEDED: signup ${row.id} (${row.business_name}) paid and is active again, so its ` +
        "campaign should resume, but sending the payment recovered emails failed:",
      err,
    );
  }
  // Email 6 to the rep and team admins. Never throws.
  await notifyClientOwner(row, buildRepPaymentRecoveredEmail, "payment recovered", owner);
}
