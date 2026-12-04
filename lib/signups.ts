import "server-only";
import { getSupabaseAdmin } from "@/lib/supabase-admin";

/**
 * pending_payment: saved, not paid yet.
 * active: paid, campaign running.
 * past_due: a renewal failed. Campaign is paused until the invoice is paid.
 * canceled: subscription ended.
 */
export type SignupStatus = "pending_payment" | "active" | "past_due" | "canceled";

/** Where the campaign itself is, set by an admin. Separate from billing (status). */
export type CampaignStatus = "not_started" | "waiting_on_creative" | "ready" | "live" | "paused" | "ended";

/** One row of public.streaming_signups (see supabase/streaming_signups.sql). */
export interface SignupRow {
  id: string;
  created_at: string;
  /** Set by a trigger on every update. Used for conditional (compare and set) updates. */
  updated_at: string;
  status: SignupStatus;

  package_id: string;
  impressions: number;
  monthly_price_cents: number;
  cpm_cents: number;

  business_name: string;
  contact_name: string;
  email: string;
  phone: string;
  website: string | null;
  business_category: string;
  business_city: string;
  business_state: string;
  business_zip: string;

  service_area_type: string;
  service_area_details: string;
  radius_miles: number | null;
  target_age_ranges: string[];
  target_gender: string;
  target_household_income: string | null;
  target_interests: string | null;
  preferred_start: string;

  creative_status: "have" | "need";
  creative_link: string | null;
  creative_specs_confirmed: boolean;
  creative_notes: string | null;
  additional_notes: string | null;

  terms_accepted_at: string;
  /** TERMS_VERSION (lib/legal.ts) the client agreed to. Null on rows from before it was tracked. */
  terms_version: string | null;

  stripe_customer_id: string | null;
  stripe_subscription_id: string | null;
  stripe_checkout_session_id: string | null;
  paid_at: string | null;
  last_payment_failed_at: string | null;

  /** Added 2026-11-27 (supabase/2026-11-27_admin.sql). */
  campaign_status: CampaignStatus;
  launched_at: string | null;
  cancel_requested_at: string | null;
  cancel_effective_at: string | null;

  /**
   * Added in stage 2 of teams and reps (supabase/2026-12-04_teams_2_attribution.sql).
   * team_id and rep_id are the current owner (null team = House).
   */
  team_id: string | null;
  rep_id: string | null;
  attribution_source: AttributionSource;
  /** Whose link it was, even if that member is no longer active. */
  attributed_member_id: string | null;
  terms_accepted_via: "client_self" | "rep_device" | "client_email" | null;
  terms_accepted_name: string | null;
  terms_accepted_ip: string | null;
  terms_accepted_user_agent: string | null;
}

/** How a client first came in. Never changes after the row is created. */
export type AttributionSource = "house" | "rep_link" | "invite" | "rep_assisted" | "inactive_rep_link";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** True for a well formed signup id. Check before querying so bad input never reaches Postgres. */
export function isSignupId(value: unknown): value is string {
  return typeof value === "string" && UUID.test(value);
}

/** Loads a signup by id. Returns null when the id is malformed or no row exists. Throws on database errors. */
export async function getSignup(id: unknown): Promise<SignupRow | null> {
  if (!isSignupId(id)) return null;
  const { data, error } = await getSupabaseAdmin()
    .from("streaming_signups")
    .select("*")
    .eq("id", id)
    .maybeSingle();
  if (error) throw new Error(`Could not load signup ${id}: ${error.message}`);
  return (data as SignupRow | null) ?? null;
}
