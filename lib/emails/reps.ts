import "server-only";
import { escapeHtml, getResend } from "@/lib/email";
import { P, emailButton, emailLayout } from "@/lib/emails/layout";
import { missingEnv } from "@/lib/env";
import { formatImpressions, formatPrice, getPackageById } from "@/lib/packages";

/*
 * Emails to reps and team admins about their clients (plan 8.1):
 *   3  client started signup        4  signed up and paid
 *   5  payment failed               6  payment recovered
 *   7  cancellation scheduled       8  client canceled
 *   9  new message                  12 signup through an inactive rep's link
 *
 * Sent to the rep with the team's admins copied (lib/teams/owners.ts
 * ownerRecipients). Each is built by a pure function (unit tested) and sent by
 * a small wrapper. Callers send these after Dioshift's own emails, each in
 * its own try/catch: a failure here never changes what Dioshift receives and
 * never makes Stripe retry.
 *
 * No money beyond the client's plan price. No rates, shares or commissions.
 * Links go to /portal, never to Stripe.
 */

export interface BuiltEmail {
  subject: string;
  html: string;
  text: string;
}

/** The client, as reps may see them. Only these fields reach a rep email. */
export interface RepEmailClient {
  businessName: string;
  contactName: string;
  email: string;
  phone: string;
  packageId: string;
  impressions: number;
  monthlyPriceCents: number;
}

/** Map a signup row to what a rep email may show. */
export function repEmailClient(row: {
  business_name: string;
  contact_name: string;
  email: string;
  phone: string;
  package_id: string;
  impressions: number;
  monthly_price_cents: number;
}): RepEmailClient {
  return {
    businessName: row.business_name,
    contactName: row.contact_name,
    email: row.email,
    phone: row.phone,
    packageId: row.package_id,
    impressions: row.impressions,
    monthlyPriceCents: row.monthly_price_cents,
  };
}

/** "Growth", or "150,000 impressions" for a package that no longer exists. */
function planName(c: RepEmailClient): string {
  return getPackageById(c.packageId)?.label ?? `${formatImpressions(c.impressions)} impressions`;
}

const price = (cents: number) => formatPrice(cents / 100);

/** "January 5" in New York, with the year when it isn't this year. */
function shortDate(value: string | Date, now: Date = new Date()): string {
  const date = new Date(value);
  const sameYear =
    date.toLocaleDateString("en-US", { timeZone: "America/New_York", year: "numeric" }) ===
    now.toLocaleDateString("en-US", { timeZone: "America/New_York", year: "numeric" });
  return date.toLocaleDateString("en-US", {
    timeZone: "America/New_York",
    month: "long",
    day: "numeric",
    ...(sameYear ? {} : { year: "numeric" }),
  });
}

type Rows = Array<[label: string, value: string]>;

const CELL = "padding:8px 12px;border-bottom:1px solid #e5e7eb;font-size:14px;vertical-align:top;";

function tableHtml(rows: Rows): string {
  const body = rows
    .map(
      ([label, value]) =>
        `<tr><td style="${CELL}color:#6b7280;width:36%;">${escapeHtml(label)}</td><td style="${CELL}color:#111827;white-space:pre-wrap;word-break:break-word;overflow-wrap:anywhere;">${escapeHtml(value)}</td></tr>`,
    )
    .join("");
  return `<table role="presentation" style="width:100%;border-collapse:collapse;">${body}</table>`;
}

function clientRows(c: RepEmailClient): Rows {
  return [
    ["Business", c.businessName],
    ["Contact", c.contactName],
    ["Email", c.email],
    ["Phone", c.phone],
    ["Plan", `${planName(c)}, ${formatImpressions(c.impressions)} impressions, ${price(c.monthlyPriceCents)} a month`],
  ];
}

const FOOTER = "You're getting this because this client came through your team on Dioshift.";

function build({
  subject,
  lead,
  rows,
  portalUrl,
  after = [],
  footer = FOOTER,
}: {
  subject: string;
  lead: string;
  rows: Rows;
  portalUrl: string;
  after?: string[];
  footer?: string;
}): BuiltEmail {
  const html = emailLayout({
    heading: subject,
    body: [
      `<div style="padding:8px 12px 4px;"><p style="${P}">${escapeHtml(lead)}</p></div>`,
      tableHtml(rows),
      `<div style="padding:16px 12px 4px;">`,
      ...after.map((p) => `<p style="${P}">${escapeHtml(p)}</p>`),
      `<p style="${P}">${emailButton("Open the portal", portalUrl)}</p>`,
      `</div>`,
    ].join(""),
    footer: escapeHtml(footer),
  });
  const text = [
    lead,
    "",
    ...rows.map(([label, value]) => `${label}: ${value}`),
    "",
    ...after.flatMap((p) => [p, ""]),
    `Open the portal: ${portalUrl}`,
    "",
    footer,
  ].join("\n");
  return { subject: subject.replace(/[\r\n]+/g, " "), html, text };
}

// 3
export function buildSignupStartedEmail(c: RepEmailClient, portalUrl: string): BuiltEmail {
  return build({
    subject: `${c.businessName} started signing up`,
    lead: `${c.businessName} started signing up for ${planName(c)}. They haven't paid yet.`,
    rows: clientRows(c),
    portalUrl,
    after: ["You'll get another email when they pay."],
  });
}

// 4
export function buildClientPaidEmail(c: RepEmailClient, portalUrl: string): BuiltEmail {
  return build({
    subject: `${c.businessName} is signed up and paid`,
    lead: `${c.businessName} is signed up and paid: ${planName(c)}, ${price(c.monthlyPriceCents)} a month.`,
    rows: clientRows(c),
    portalUrl,
  });
}

// 5
export function buildRepPaymentFailedEmail(c: RepEmailClient, portalUrl: string): BuiltEmail {
  return build({
    subject: `${c.businessName}'s payment didn't go through`,
    lead: `${c.businessName}'s payment didn't go through. Their campaign is paused. You may want to reach out.`,
    rows: clientRows(c),
    portalUrl,
    after: ["We've emailed them a link to update their card. Their campaign starts again as soon as they pay."],
  });
}

// 6
export function buildRepPaymentRecoveredEmail(c: RepEmailClient, portalUrl: string): BuiltEmail {
  return build({
    subject: `${c.businessName} paid. Their campaign is back on.`,
    lead: `${c.businessName} paid. Their campaign is back on.`,
    rows: clientRows(c),
    portalUrl,
  });
}

// 7
export function buildRepCancellationScheduledEmail(c: RepEmailClient, effectiveAt: string | Date, portalUrl: string, now?: Date): BuiltEmail {
  const when = shortDate(effectiveAt, now);
  return build({
    subject: `${c.businessName} is scheduled to cancel`,
    lead: `${c.businessName} is scheduled to cancel on ${when}.`,
    rows: clientRows(c),
    portalUrl,
    after: ["Their campaign runs until then. You may want to reach out."],
  });
}

// 8
export function buildRepCanceledEmail(c: RepEmailClient, portalUrl: string): BuiltEmail {
  return build({
    subject: `${c.businessName}'s plan has ended`,
    lead: `${c.businessName}'s plan has ended.`,
    rows: clientRows(c),
    portalUrl,
  });
}

// 12
export function buildInactiveRepSignupEmail(c: RepEmailClient, oldRepName: string, portalUrl: string): BuiltEmail {
  return build({
    subject: `${c.businessName} signed up through ${oldRepName}'s old link`,
    lead: `Someone signed up through ${oldRepName}'s old link. Assign them to a rep.`,
    rows: clientRows(c),
    portalUrl,
    after: ["The rep on that link is no longer active, so this client belongs to your team with no rep for now. They haven't paid yet."],
    footer: "You're getting this because you're a team admin on Dioshift.",
  });
}

// 9
export interface RepMessage {
  name: string;
  businessName: string;
  email: string;
  phone: string;
  message: string;
}

export function buildRepMessageEmail(m: RepMessage, portalUrl: string): BuiltEmail {
  const subject = `New message from ${m.name}, ${m.businessName}`;
  const lead = `${m.name} from ${m.businessName} sent a message through the Dioshift contact form after following your link. Reply to this email to answer them.`;
  const rows: Rows = [
    ["Name", m.name],
    ["Business", m.businessName],
    ["Email", m.email],
    ["Phone", m.phone || "Not provided"],
  ];
  const html = emailLayout({
    heading: subject,
    body: [
      `<div style="padding:8px 12px 4px;"><p style="${P}">${escapeHtml(lead)}</p></div>`,
      tableHtml(rows),
      `<div style="padding:16px 12px 4px;">`,
      `<div style="font-size:14px;color:#6b7280;margin-bottom:8px;">Message</div>`,
      `<div style="font-size:15px;line-height:1.6;color:#111827;white-space:pre-wrap;margin-bottom:16px;">${escapeHtml(m.message)}</div>`,
      `<p style="${P}">${emailButton("Open the portal", portalUrl)}</p>`,
      `</div>`,
    ].join(""),
    footer: escapeHtml(FOOTER.replace("this client", "this visitor")),
  });
  const text = [lead, "", ...rows.map(([l, v]) => `${l}: ${v}`), "", "Message:", m.message, "", `Open the portal: ${portalUrl}`].join("\n");
  return { subject: subject.replace(/[\r\n]+/g, " "), html, text };
}

// ---------------------------------------------------------------------------
// Sending
// ---------------------------------------------------------------------------

const EMAIL_ENV = ["RESEND_API_KEY", "CONTACT_FROM_EMAIL"] as const;

/** Sends one rep email. Throws on failure; callers log it and carry on. */
export async function sendRepEmail(
  recipients: { to: string[]; cc: string[] },
  email: BuiltEmail,
  replyTo?: string,
): Promise<void> {
  const missing = missingEnv(EMAIL_ENV);
  if (missing.length > 0) {
    throw new Error(`Rep emails are not configured. Missing environment variable(s): ${missing.join(", ")}.`);
  }
  if (recipients.to.length === 0) return;
  const { error } = await getResend().emails.send({
    from: process.env.CONTACT_FROM_EMAIL!.trim(),
    to: recipients.to,
    ...(recipients.cc.length ? { cc: recipients.cc } : {}),
    ...(replyTo ? { replyTo } : {}),
    subject: email.subject,
    html: email.html,
    text: email.text,
  });
  if (error) throw new Error(`Resend rejected "${email.subject}": ${error.message}`);
}
