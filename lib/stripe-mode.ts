/*
 * Test or live, from the Stripe secret key (plan 5.4, mode guard).
 * sk_live_ and rk_live_ are live; sk_test_ and rk_test_ are test.
 * Pure, so the webhook guard is unit tested without Stripe.
 */

export type StripeMode = "live" | "test";

/** The mode of a secret or restricted key, or null when it isn't one. */
export function stripeKeyMode(key: string | null | undefined): StripeMode | null {
  const k = key?.trim() ?? "";
  if (/^(sk|rk)_live_/.test(k)) return "live";
  if (/^(sk|rk)_test_/.test(k)) return "test";
  return null;
}

/** True when an event's livemode matches the mode of our key. */
export function eventMatchesMode(livemode: boolean, mode: StripeMode): boolean {
  return livemode === (mode === "live");
}
