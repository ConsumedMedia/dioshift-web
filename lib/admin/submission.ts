import { formatCents, formatCount, formatDate, formatDateTime, isYmd } from "@/lib/admin/format";
import { BILLING, CAMPAIGN, billingKey, campaignStatus } from "@/lib/admin/status";
import { getPackageById } from "@/lib/packages";
import type { SignupRow } from "@/lib/signups";

/*
 * Everything a client submitted on the signup form, grouped the way the admin
 * shows it. The client detail page, the quick view panel and the "Copy all"
 * text are all built from this, so the three always match.
 *
 * Plain data only (strings and booleans): it's sent to the browser as JSON by
 * /api/admin/clients/[id]/summary.
 */

export type SubmittedLinkKind = "tel" | "mailto" | "web";

export interface SubmittedField {
  label: string;
  /** What's shown and copied. "" when the client left it blank. */
  value: string;
  /** Shown instead of a blank value, e.g. "Not given". */
  emptyLabel?: string;
  /** Makes the value clickable. Web links are only ever http or https. */
  link?: { kind: SubmittedLinkKind; href: string };
  /** A value that should have been a web link but isn't one. */
  notAWebLink?: boolean;
  /** Free text that keeps its line breaks. */
  multiline?: boolean;
}

export type SubmittedSectionId = "contact" | "business" | "plan" | "targeting" | "commercial" | "notes";

export interface SubmittedSection {
  id: SubmittedSectionId;
  title: string;
  fields: SubmittedField[];
}

export interface ClientSubmission {
  id: string;
  businessName: string;
  billingLabel: string;
  campaignLabel: string;
  sections: SubmittedSection[];
  /** The "Copy all" text: every section as plain text. */
  text: string;
}

// ---------------------------------------------------------------------------
// Value helpers
// ---------------------------------------------------------------------------

/** Only http and https links are ever made clickable. */
export function httpUrl(value: string | null | undefined): string | null {
  if (!value) return null;
  try {
    const url = new URL(value);
    return url.protocol === "http:" || url.protocol === "https:" ? url.href : null;
  } catch {
    return null;
  }
}

/** Digits only. "(614) 555-0142" becomes "6145550142". */
export function phoneDigits(value: string): string {
  return value.replace(/\D/g, "");
}

/**
 * "(614) 555-0142" for a 10 digit US number (or 11 digits starting with 1).
 * Anything else is shown as the client typed it.
 */
export function formatPhone(value: string): string {
  let digits = phoneDigits(value);
  if (digits.length === 11 && digits.startsWith("1")) digits = digits.slice(1);
  if (digits.length !== 10) return value.trim();
  return `(${digits.slice(0, 3)}) ${digits.slice(3, 6)}-${digits.slice(6)}`;
}

/** tel: link with the raw digits (and a leading + if the client typed one). Null when there are no digits. */
export function phoneHref(value: string): string | null {
  const raw = value.replace(/[^\d+]/g, "").replace(/(?!^)\+/g, "");
  return /\d/.test(raw) ? `tel:${raw}` : null;
}

export function mailtoHref(email: string): string | null {
  const trimmed = email.trim();
  return trimmed ? `mailto:${trimmed}` : null;
}

export const SERVICE_AREA: Record<string, string> = {
  radius: "Radius",
  zip_codes: "ZIP codes",
  cities: "Cities",
  counties: "Counties",
};

const GENDER: Record<string, string> = { all: "Everyone", male: "Men", female: "Women" };

function preferredStart(value: string): string {
  if (value === "asap") return "As soon as possible";
  return isYmd(value) ? formatDate(`${value}T12:00:00Z`) : value;
}

const text = (value: string | null | undefined) => (value ?? "").trim();

function webField(label: string, value: string | null): SubmittedField {
  const shown = text(value);
  const href = httpUrl(shown);
  return {
    label,
    value: shown,
    emptyLabel: "Not given",
    link: href ? { kind: "web", href } : undefined,
    notAWebLink: Boolean(shown && !href),
  };
}

// ---------------------------------------------------------------------------
// Sections
// ---------------------------------------------------------------------------

export function submissionSections(row: SignupRow): SubmittedSection[] {
  const pkg = getPackageById(row.package_id);
  const phone = text(row.phone);
  const email = text(row.email);
  const telHref = phoneHref(phone);
  const emailHref = mailtoHref(email);
  const location = [text(row.business_city), [text(row.business_state), text(row.business_zip)].filter(Boolean).join(" ")]
    .filter(Boolean)
    .join(", ");

  const targeting: SubmittedField[] = [
    { label: "Service area", value: SERVICE_AREA[row.service_area_type] ?? text(row.service_area_type), emptyLabel: "Not given" },
    { label: "Area details", value: text(row.service_area_details), emptyLabel: "Not given", multiline: true },
  ];
  if (row.radius_miles !== null || row.service_area_type === "radius") {
    targeting.push({ label: "Radius", value: row.radius_miles !== null ? `${row.radius_miles} miles` : "", emptyLabel: "Not given" });
  }
  targeting.push(
    { label: "Ages", value: (row.target_age_ranges ?? []).join(", "), emptyLabel: "Not given" },
    { label: "Gender", value: GENDER[row.target_gender] ?? text(row.target_gender), emptyLabel: "Not given" },
    // Blank means the client chose no income targeting.
    { label: "Household income", value: text(row.target_household_income) || "Any" },
    { label: "Interests", value: text(row.target_interests), emptyLabel: "Not given", multiline: true },
    { label: "Preferred start", value: preferredStart(text(row.preferred_start)), emptyLabel: "Not given" },
  );

  const commercial: SubmittedField[] = [
    { label: "Status", value: row.creative_status === "need" ? "Needs a commercial made" : "Has a commercial" },
  ];
  if (row.creative_status === "have" || row.creative_link) commercial.push(webField("Commercial link", row.creative_link));
  if (row.creative_status === "have") {
    commercial.push({ label: "Specs confirmed", value: row.creative_specs_confirmed ? "Yes" : "No" });
  }
  commercial.push({ label: "Creative notes", value: text(row.creative_notes), emptyLabel: "No notes", multiline: true });

  return [
    {
      id: "contact",
      title: "Contact",
      fields: [
        { label: "Contact name", value: text(row.contact_name), emptyLabel: "Not given" },
        { label: "Phone", value: formatPhone(phone), emptyLabel: "Not given", link: telHref ? { kind: "tel", href: telHref } : undefined },
        { label: "Email", value: email, emptyLabel: "Not given", link: emailHref ? { kind: "mailto", href: emailHref } : undefined },
      ],
    },
    {
      id: "business",
      title: "Business",
      fields: [
        { label: "Business name", value: text(row.business_name), emptyLabel: "Not given" },
        { label: "Category", value: text(row.business_category), emptyLabel: "Not given" },
        { label: "Location", value: location, emptyLabel: "Not given" },
        webField("Website", row.website),
      ],
    },
    {
      id: "plan",
      title: "Plan and billing",
      fields: [
        { label: "Package", value: pkg ? `${pkg.label}, ${formatCount(row.impressions)} impressions` : `${row.package_id}, ${formatCount(row.impressions)} impressions` },
        { label: "Monthly price", value: `${formatCents(row.monthly_price_cents)} / month` },
        { label: "CPM", value: formatCents(row.cpm_cents) },
        { label: "Signed up", value: formatDateTime(row.created_at) },
        { label: "Terms accepted", value: formatDateTime(row.terms_accepted_at), emptyLabel: "Not recorded" },
        { label: "Terms version", value: text(row.terms_version), emptyLabel: "Not recorded" },
      ],
    },
    { id: "targeting", title: "Targeting", fields: targeting },
    { id: "commercial", title: "Commercial", fields: commercial },
    {
      id: "notes",
      title: "Notes from the form",
      fields: [{ label: "Additional notes", value: text(row.additional_notes), emptyLabel: "No notes", multiline: true }],
    },
  ];
}

/** One field as it appears in "Copy all". */
export function fieldText(field: SubmittedField): string {
  return field.value || field.emptyLabel || "";
}

/**
 * Plain text for pasting into an email, a text message or a notes app.
 * Multi-line answers go on their own lines below the label.
 */
export function submissionText(businessName: string, sections: SubmittedSection[], status?: string): string {
  const lines: string[] = [businessName];
  if (status) lines.push(status);
  for (const section of sections) {
    lines.push("", section.title.toUpperCase());
    for (const field of section.fields) {
      const value = fieldText(field);
      if (value.includes("\n")) {
        lines.push(`${field.label}:`, ...value.split(/\r?\n/).map((line) => `  ${line}`.trimEnd()));
      } else {
        lines.push(`${field.label}: ${value}`);
      }
    }
  }
  return lines.join("\n");
}

export function buildSubmission(row: SignupRow, now: Date = new Date()): ClientSubmission {
  const sections = submissionSections(row);
  const billingLabel = BILLING[billingKey(row, now)].label;
  const campaignLabel = CAMPAIGN[campaignStatus(row)].label;
  return {
    id: row.id,
    businessName: text(row.business_name) || "Unnamed business",
    billingLabel,
    campaignLabel,
    sections,
    text: submissionText(text(row.business_name) || "Unnamed business", sections, `Billing: ${billingLabel}. Campaign: ${campaignLabel}.`),
  };
}

/** The sections by id, for pages that place each one in its own panel. */
export function sectionsById(sections: SubmittedSection[]): Record<SubmittedSectionId, SubmittedSection> {
  return Object.fromEntries(sections.map((s) => [s.id, s])) as Record<SubmittedSectionId, SubmittedSection>;
}
