import Stripe from "stripe";

/*
 * Scheduled cancellations. The admin and the Stripe webhook both read a
 * subscription through these helpers, so they always agree on the date and
 * a change made by the admin never looks like a new change to the webhook.
 *
 * API version 2026-11-18.endive keeps current_period_end on each
 * subscription item, not on the subscription itself.
 */

/**
 * Prefix of the idempotency key on every Stripe request the admin makes.
 * Stripe echoes it on the resulting event (event.request.idempotency_key),
 * which tells the webhook that the admin already logged this change.
 */
export const ADMIN_IDEMPOTENCY_PREFIX = "dioshift-admin-";

export function adminIdempotencyKey(kind: "cancel" | "uncancel", signupId: string, nonce: string): string {
  return `${ADMIN_IDEMPOTENCY_PREFIX}${kind}-${signupId}-${nonce}`;
}

export function isAdminRequest(event: { request?: { idempotency_key?: string | null } | null }): boolean {
  return event.request?.idempotency_key?.startsWith(ADMIN_IDEMPOTENCY_PREFIX) ?? false;
}

/** End of the current billing period: the latest current_period_end across the items. */
export function periodEndOf(subscription: Stripe.Subscription): Date | null {
  const ends = (subscription.items?.data ?? []).map((item) => item.current_period_end).filter((n) => Number.isFinite(n));
  return ends.length ? new Date(Math.max(...ends) * 1000) : null;
}

/**
 * Whether the subscription is set to end, and when. Covers both ways Stripe
 * can hold it: cancel_at_period_end (what the admin sets) and a cancel_at
 * date (what the Stripe Dashboard may set).
 */
export function cancellationOf(subscription: Stripe.Subscription): { scheduled: boolean; effectiveAt: Date | null } {
  if (subscription.status === "canceled") return { scheduled: false, effectiveAt: null };
  if (subscription.cancel_at) return { scheduled: true, effectiveAt: new Date(subscription.cancel_at * 1000) };
  if (subscription.cancel_at_period_end) return { scheduled: true, effectiveAt: periodEndOf(subscription) };
  return { scheduled: false, effectiveAt: null };
}

/** Same instant to the second (Postgres and Stripe round differently). */
export function sameInstant(a: string | Date | null, b: string | Date | null): boolean {
  if (!a || !b) return !a && !b;
  return Math.floor(new Date(a).getTime() / 1000) === Math.floor(new Date(b).getTime() / 1000);
}

/** A Stripe failure in plain language, for the admin. Always says nothing changed. */
export function stripeErrorMessage(err: unknown): string {
  const nothing = "Nothing was changed.";
  if (err instanceof Stripe.errors.StripeConnectionError) {
    return `We couldn't reach Stripe. ${nothing} Check your connection and try again.`;
  }
  if (err instanceof Stripe.errors.StripeAuthenticationError || err instanceof Stripe.errors.StripePermissionError) {
    return `Stripe didn't accept this site's API key. ${nothing} Check STRIPE_SECRET_KEY.`;
  }
  if (err instanceof Stripe.errors.StripeRateLimitError) {
    return `Stripe is busy right now. ${nothing} Wait a moment and try again.`;
  }
  if (err instanceof Stripe.errors.StripeInvalidRequestError) {
    if (err.code === "resource_missing") return `Stripe couldn't find this subscription. ${nothing}`;
    return `Stripe said: ${err.message} ${nothing}`;
  }
  if (err instanceof Stripe.errors.StripeError) {
    return `Stripe had a problem: ${err.message} ${nothing} Try again in a moment.`;
  }
  return `Something went wrong talking to Stripe. ${nothing} Try again in a moment.`;
}
