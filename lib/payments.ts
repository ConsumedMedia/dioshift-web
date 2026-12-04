import "server-only";
import type Stripe from "stripe";
import { logActivity } from "@/lib/admin/activity";
import { ymdInNewYork } from "@/lib/admin/format";
import { isSignupId } from "@/lib/signups";
import { getStripe, idOf, isOurs } from "@/lib/stripe";
import { eventMatchesMode, type StripeMode } from "@/lib/stripe-mode";
import { getSupabaseAdmin } from "@/lib/supabase-admin";

/*
 * Payment records (plan 5.4, item 2). Every paid invoice on one of our
 * subscriptions, the first payment and every renewal, gets one
 * signup_payments row with the owner (team and rep) as they were at paid_at.
 * House clients get rows too. Stage 5 calculates commissions from these rows;
 * this stage writes no commission entries and sends no emails.
 *
 * The software only reads Stripe here. It never moves money.
 */

/** The subscription (and signup) behind one of our invoices. */
export type InvoiceRef = { subscriptionId: string; signupId: string | null };

/** The subscription (and signup) behind one of our invoices, or null if it isn't ours. */
export function ourInvoice(invoice: Pick<Stripe.Invoice, "parent">): InvoiceRef | null {
  const details = invoice.parent?.subscription_details;
  if (!isOurs(details?.metadata)) return null;
  const subscriptionId = idOf(details?.subscription);
  if (!subscriptionId) return null;
  const signupId = details?.metadata?.signup_id;
  return { subscriptionId, signupId: isSignupId(signupId) ? signupId : null };
}

/** Total tax on the invoice in cents (sum of total_taxes[].amount). No tax is collected today, so this is 0. */
export function invoiceTaxCents(invoice: Pick<Stripe.Invoice, "total_taxes">): number {
  return (invoice.total_taxes ?? []).reduce((sum, t) => sum + (Number.isFinite(t.amount) ? t.amount : 0), 0);
}

/** What commissions are calculated on: amount paid excluding tax, never below 0. */
export function commissionBaseCents(amountPaidCents: number, taxCents: number): number {
  return Math.max(0, amountPaidCents - taxCents);
}

/** The month a payment counts in: "2026-12-01" for any moment in December, New York time. */
export function periodMonthOf(paidAt: Date): string {
  return `${ymdInNewYork(paidAt).slice(0, 7)}-01`;
}

export interface PaymentRefs {
  paymentIntentId: string | null;
  chargeId: string | null;
}

/** The payment intent and charge of the paid default payment, from an invoice's payments. */
export function paymentRefsFrom(payments: readonly Stripe.InvoicePayment[]): PaymentRefs {
  const paid = payments.filter((p) => p.status === "paid");
  const pick = paid.find((p) => p.is_default) ?? paid[0] ?? payments.find((p) => p.is_default) ?? payments[0];
  if (!pick) return { paymentIntentId: null, chargeId: null };
  return {
    paymentIntentId: idOf(pick.payment?.payment_intent ?? null),
    chargeId: idOf(pick.payment?.charge ?? null),
  };
}

/**
 * Invoices no longer carry charge or payment_intent directly. Uses the
 * invoice's payments when the event included them, otherwise lists them
 * (a read). Throws if Stripe can't be reached, so the webhook retries.
 */
export async function fetchPaymentRefs(invoice: Pick<Stripe.Invoice, "id" | "payments">): Promise<PaymentRefs> {
  if (invoice.payments?.data?.length) return paymentRefsFrom(invoice.payments.data);
  if (!invoice.id) return { paymentIntentId: null, chargeId: null };
  const list = await getStripe().invoicePayments.list({ invoice: invoice.id, limit: 10 });
  return paymentRefsFrom(list.data);
}

/** The fields of a Stripe invoice that recordPayment reads. */
export type PaidInvoice = Pick<
  Stripe.Invoice,
  "id" | "livemode" | "amount_paid" | "billing_reason" | "total_taxes" | "status_transitions" | "parent" | "payments"
>;

export interface PaymentRow {
  id: string;
  signup_id: string;
  stripe_invoice_id: string;
  stripe_subscription_id: string;
  stripe_payment_intent_id: string | null;
  stripe_charge_id: string | null;
  billing_reason: string | null;
  amount_paid_cents: number;
  tax_cents: number;
  base_cents: number;
  retail_cpm_cents: number;
  paid_at: string;
  period_month: string;
  team_id: string | null;
  rep_id: string | null;
  refunded_cents: number;
  dispute_status: string | null;
  created_at: string;
}

export type RecordPaymentResult =
  | { recorded: true; payment: PaymentRow }
  | { recorded: false; reason: "mode_mismatch" | "not_ours" | "nothing_paid" | "no_signup" | "duplicate" };

export interface RecordPaymentOptions {
  /** The mode of STRIPE_SECRET_KEY. Events from the other mode are ignored. */
  keyMode: StripeMode;
  /** Defaults to fetchPaymentRefs (reads Stripe). Tests pass a local stand-in. */
  fetchRefs?: (invoice: PaidInvoice) => Promise<PaymentRefs>;
  /** For the paid_at fallback when Stripe sent none. */
  now?: Date;
}

/** The owner covering a moment, from signup_assignments. No row = House. */
export async function ownerAt(signupId: string, at: Date): Promise<{ team_id: string | null; rep_id: string | null }> {
  const iso = at.toISOString();
  const { data, error } = await getSupabaseAdmin()
    .from("signup_assignments")
    .select("team_id, rep_id")
    .eq("signup_id", signupId)
    .lte("started_at", iso)
    .or(`ended_at.is.null,ended_at.gt.${iso}`)
    .order("started_at", { ascending: false })
    .limit(1);
  if (error) throw new Error(`Could not look up the owner of ${signupId}: ${error.message}`);
  const row = (data as { team_id: string | null; rep_id: string | null }[] | null)?.[0];
  return { team_id: row?.team_id ?? null, rep_id: row?.rep_id ?? null };
}

async function findSignup(ref: InvoiceRef): Promise<{ id: string; cpm_cents: number } | null> {
  const db = getSupabaseAdmin();
  if (ref.signupId) {
    const { data, error } = await db.from("streaming_signups").select("id, cpm_cents").eq("id", ref.signupId).maybeSingle();
    if (error) throw new Error(`Could not load signup ${ref.signupId}: ${error.message}`);
    if (data) return data as { id: string; cpm_cents: number };
  }
  const { data, error } = await db
    .from("streaming_signups")
    .select("id, cpm_cents")
    .eq("stripe_subscription_id", ref.subscriptionId)
    .order("created_at", { ascending: true })
    .limit(1);
  if (error) throw new Error(`Could not look up signup for ${ref.subscriptionId}: ${error.message}`);
  return ((data ?? []) as { id: string; cpm_cents: number }[])[0] ?? null;
}

/**
 * Records one paid invoice. Idempotent on the invoice id: a retried or
 * duplicate event inserts nothing and returns "duplicate". Throws on
 * database (or Stripe read) errors so Stripe retries the event.
 */
export async function recordPayment(invoice: PaidInvoice, options: RecordPaymentOptions): Promise<RecordPaymentResult> {
  // Same check as the webhook's mode guard, so this can never record the other mode's money.
  if (!eventMatchesMode(invoice.livemode, options.keyMode)) return { recorded: false, reason: "mode_mismatch" };

  const ref = ourInvoice(invoice);
  if (!ref || !invoice.id) return { recorded: false, reason: "not_ours" };
  if (!invoice.amount_paid || invoice.amount_paid <= 0) return { recorded: false, reason: "nothing_paid" };

  const db = getSupabaseAdmin();

  // Cheap check first, so a retry doesn't read Stripe again. The insert below is what guarantees one row.
  const existing = await db.from("signup_payments").select("id").eq("stripe_invoice_id", invoice.id).limit(1);
  if (existing.error) throw new Error(`Could not check payment ${invoice.id}: ${existing.error.message}`);
  if ((existing.data ?? []).length > 0) return { recorded: false, reason: "duplicate" };

  const signup = await findSignup(ref);
  if (!signup) {
    console.error(
      `[payments] Invoice ${invoice.id} was paid on subscription ${ref.subscriptionId}, but no signup matches it. Not recorded.`,
    );
    return { recorded: false, reason: "no_signup" };
  }

  const paidAtUnix = invoice.status_transitions?.paid_at;
  if (!paidAtUnix) {
    console.warn(`[payments] Invoice ${invoice.id} has no paid_at. Using the time it was processed.`);
  }
  const paidAt = paidAtUnix ? new Date(paidAtUnix * 1000) : (options.now ?? new Date());

  const owner = await ownerAt(signup.id, paidAt);
  const taxCents = invoiceTaxCents(invoice);
  const refs = await (options.fetchRefs ?? fetchPaymentRefs)(invoice);

  const { data, error } = await db
    .from("signup_payments")
    .upsert(
      {
        signup_id: signup.id,
        stripe_invoice_id: invoice.id,
        stripe_subscription_id: ref.subscriptionId,
        stripe_payment_intent_id: refs.paymentIntentId,
        stripe_charge_id: refs.chargeId,
        billing_reason: invoice.billing_reason ?? null,
        amount_paid_cents: invoice.amount_paid,
        tax_cents: taxCents,
        base_cents: commissionBaseCents(invoice.amount_paid, taxCents),
        retail_cpm_cents: signup.cpm_cents,
        paid_at: paidAt.toISOString(),
        period_month: periodMonthOf(paidAt),
        team_id: owner.team_id,
        rep_id: owner.rep_id,
      },
      { onConflict: "stripe_invoice_id", ignoreDuplicates: true },
    )
    .select("*");
  if (error) throw new Error(`Could not record payment ${invoice.id}: ${error.message}`);

  const payment = (data as PaymentRow[] | null)?.[0];
  if (!payment) return { recorded: false, reason: "duplicate" };

  // The first payment is logged as payment_succeeded by checkout.session.completed.
  if (invoice.billing_reason !== "subscription_create") {
    await logActivity(signup.id, "stripe", "payment_received", {
      amount_cents: invoice.amount_paid,
      invoice_id: invoice.id,
    });
  }
  return { recorded: true, payment };
}
