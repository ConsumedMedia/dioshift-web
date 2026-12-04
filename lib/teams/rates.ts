import { CPM } from "@/lib/packages";
import type { RateChangeRow } from "@/lib/teams/types";

/*
 * Rate units and display. Money in integer cents, CPMs in cents per 1,000
 * impressions, shares in basis points (1% = 100 bps, 0 to 10000).
 * Commission math itself arrives in stage 5 (lib/commissions/*).
 */

export const MAX_BPS = 10000;

/** The price book's retail CPM in cents. Only 'standard' exists today (lib/packages.ts). */
export function priceBookCpmCents(priceBook: string = "standard"): number {
  if (priceBook !== "standard") throw new Error(`Unknown price book: ${priceBook}`);
  return Math.round(CPM * 100);
}

/** Why a wholesale CPM can't be saved, or null when it's fine. Must be above 0 and below the retail CPM. */
export function wholesaleCpmProblem(cents: number, priceBook: string = "standard"): string | null {
  if (!Number.isInteger(cents) || cents <= 0) return "Enter a wholesale CPM above $0.";
  const retail = priceBookCpmCents(priceBook);
  if (cents >= retail) return `The wholesale CPM must be below the retail CPM (${formatCpm(retail)}).`;
  return null;
}

/**
 * Dollars typed in a form ("15", "15.5", "$15.37") to cents, or null if it
 * isn't a plain dollar amount with at most two decimals.
 */
export function parseDollarsToCents(input: string): number | null {
  const cleaned = input.trim().replace(/^\$/, "").replace(/,/g, "");
  if (!/^\d{1,6}(\.\d{1,2})?$/.test(cleaned)) return null;
  const [whole, frac = ""] = cleaned.split(".");
  return Number(whole) * 100 + Number(frac.padEnd(2, "0"));
}

/** A percent typed in a form ("50", "52.5", "50%") to bps, or null. 0 to 100, at most two decimals. */
export function parsePercentToBps(input: string): number | null {
  const cleaned = input.trim().replace(/%$/, "").trim();
  if (!/^\d{1,3}(\.\d{1,2})?$/.test(cleaned)) return null;
  const [whole, frac = ""] = cleaned.split(".");
  const bps = Number(whole) * 100 + Number(frac.padEnd(2, "0"));
  return bps <= MAX_BPS ? bps : null;
}

/** 1537 -> "$15.37", 1500 -> "$15.00" */
export function formatCpm(cents: number): string {
  return `$${(cents / 100).toFixed(2)}`;
}

/** 5000 -> "50%", 5250 -> "52.5%", 3333 -> "33.33%" */
export function formatBps(bps: number): string {
  return `${Number((bps / 100).toFixed(2))}%`;
}

/**
 * A rep's effective rate in bps of each payment: share x (retail - wholesale) / retail.
 * 50% share, $25 retail, $15 wholesale -> 2000 (20%). Wholesale at or above
 * retail gives 0. The only rate a rep is ever shown (plan 7.4).
 */
export function effectiveRateBps(shareBps: number, retailCpmCents: number, wholesaleCpmCents: number): number {
  if (retailCpmCents <= 0 || wholesaleCpmCents >= retailCpmCents) return 0;
  return (shareBps * (retailCpmCents - wholesaleCpmCents)) / retailCpmCents;
}

/** Effective rate as shown: a percent with at most one decimal. 2000 -> "20%", 1666.67 -> "16.7%". */
export function formatEffectiveRate(bps: number): string {
  return `${Number((bps / 100).toFixed(1))}%`;
}

/**
 * The value in effect at `at` for one kind and level: the latest change with
 * effective_at <= at. `memberId` null = team level. Undefined = no change in
 * effect yet (for the team default share, that means "not set").
 */
export function rateInEffect(
  changes: readonly Pick<RateChangeRow, "kind" | "member_id" | "value" | "effective_at">[],
  kind: RateChangeRow["kind"],
  memberId: string | null,
  at: Date,
): { value: number | null } | undefined {
  let best: (typeof changes)[number] | undefined;
  for (const change of changes) {
    if (change.kind !== kind || change.member_id !== memberId) continue;
    if (new Date(change.effective_at).getTime() > at.getTime()) continue;
    if (!best || new Date(change.effective_at).getTime() >= new Date(best.effective_at).getTime()) best = change;
  }
  return best ? { value: best.value } : undefined;
}
