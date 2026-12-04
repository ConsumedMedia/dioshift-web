import { signupAttributionColumns, type Attribution } from "@/lib/attribution";
import { TERMS_VERSION } from "@/lib/legal";
import { findPackage, getPriceBook } from "@/lib/packages";
import type { SignupData } from "@/lib/signup-schema";

/*
 * The streaming_signups row for a self-serve signup (plan 4.6 and 5.1):
 * the form, the price from the team's price book (never the browser), the
 * owner columns from the attribution, and the Terms record. The insert
 * trigger opens the first signup_assignments row for a team signup.
 */

export const USER_AGENT_MAX = 500;

export interface TermsRecordInput {
  /** The full name the client typed next to the Terms checkbox. */
  name: string;
  /** From clientIp(request). "unknown" or blank is stored as null. */
  ip: string | null;
  userAgent: string | null;
}

const toCents = (dollars: number) => Math.round(dollars * 100);

/** Thrown when the package isn't in the team's price book. */
export class UnknownPackageError extends Error {}

export function buildSignupInsert({
  data,
  attribution,
  terms,
  now = new Date(),
}: {
  data: SignupData;
  attribution: Attribution | null;
  terms: TermsRecordInput;
  now?: Date;
}): Record<string, unknown> {
  const book = getPriceBook(attribution ? { price_book: attribution.team.priceBook } : null);
  const pkg = findPackage(book, data.packageId);
  if (!pkg) throw new UnknownPackageError(`Package ${data.packageId} isn't in this price book.`);

  const ip = terms.ip?.trim();
  const userAgent = terms.userAgent?.trim();
  return {
    status: "pending_payment",
    package_id: pkg.id,
    impressions: pkg.impressions,
    monthly_price_cents: toCents(pkg.monthlyPrice),
    cpm_cents: toCents(book.cpm),
    ...formColumns(data),
    ...signupAttributionColumns(attribution),
    terms_accepted_at: now.toISOString(),
    // Always the server's current version. Never read from the request.
    terms_version: TERMS_VERSION,
    terms_accepted_via: "client_self",
    terms_accepted_name: terms.name.trim(),
    terms_accepted_ip: ip && ip !== "unknown" ? ip : null,
    terms_accepted_user_agent: userAgent ? userAgent.slice(0, USER_AGENT_MAX) : null,
  };
}

/** Map validated form data to table columns. Blank optional text becomes null. */
export function formColumns(data: SignupData) {
  const orNull = (v: string) => (v === "" ? null : v);
  const isRadius = data.serviceAreaType === "radius";
  const have = data.creativeStatus === "have";

  return {
    business_name: data.businessName,
    contact_name: data.contactName,
    email: data.email.toLowerCase(),
    phone: data.phone,
    website: orNull(data.website),
    business_category:
      data.businessCategory === "Other" ? `Other: ${data.businessCategoryOther}` : data.businessCategory,
    business_city: data.businessCity,
    business_state: data.businessState,
    business_zip: data.businessZip,

    service_area_type: data.serviceAreaType,
    service_area_details: isRadius
      ? `${data.radiusMiles} miles around ${data.businessCity}, ${data.businessState} ${data.businessZip}`
      : data.serviceAreaDetails,
    radius_miles: isRadius ? data.radiusMiles : null,
    target_age_ranges: data.targetAgeRanges,
    target_gender: data.targetGender,
    target_household_income: orNull(data.targetHouseholdIncome),
    target_interests: orNull(data.targetInterests),
    preferred_start: data.preferredStart,

    creative_status: data.creativeStatus,
    creative_link: have ? data.creativeLink : null,
    creative_specs_confirmed: have ? data.creativeSpecsConfirmed : false,
    creative_notes: have ? null : orNull(data.creativeNotes),
    additional_notes: orNull(data.additionalNotes),
  };
}
