import "server-only";
import { escapeHtml, getResend } from "@/lib/email";
import { P, emailLayout as layout } from "@/lib/emails/layout";
import { missingEnv } from "@/lib/env";
import { formatImpressions, formatPrice, getPackageById } from "@/lib/packages";
import type { SignupRow } from "@/lib/signups";
import { stripeDashboardUrl } from "@/lib/stripe";
import { hasOwnTeamName } from "@/lib/teams/names";

/*
 * Signup emails. Same look as the contact form email (app/api/contact/route.ts):
 * a dark header bar over a white card, with label/value rows. Every value that
 * came from a person or from Stripe is escaped before it goes into HTML.
 */

const EMAIL_ENV = ["RESEND_API_KEY", "CONTACT_FROM_EMAIL", "SIGNUP_NOTIFY_EMAILS"] as const;

/** Every address in SIGNUP_NOTIFY_EMAILS (comma separated). */
export function notifyEmails(): string[] {
  return (process.env.SIGNUP_NOTIFY_EMAILS ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
}

/** Throws with a clear message if email isn't configured. */
function assertEmailConfigured() {
  const missing = missingEnv(EMAIL_ENV);
  if (missing.length > 0 || notifyEmails().length === 0) {
    throw new Error(
      `Signup emails are not configured. Missing environment variable(s): ${
        missing.length ? missing.join(", ") : "SIGNUP_NOTIFY_EMAILS (no addresses)"
      }. Add them to .env.local (see .env.example) and restart the server.`,
    );
  }
}

async function send(message: { to: string[]; replyTo: string | string[]; subject: string; html: string; text: string }) {
  const { error } = await getResend().emails.send({
    from: process.env.CONTACT_FROM_EMAIL!.trim(),
    ...message,
    // Subjects carry a business name; keep them on one line.
    subject: message.subject.replace(/[\r\n]+/g, " "),
  });
  if (error) throw new Error(`Resend rejected "${message.subject}": ${error.message}`);
}

// ---------------------------------------------------------------------------
// Formatting
// ---------------------------------------------------------------------------

const AREA_TYPES: Record<string, string> = {
  radius: "Radius around the business",
  zip_codes: "Zip codes",
  cities: "Cities",
  counties: "Counties",
};
const GENDERS: Record<string, string> = { all: "All", male: "Men", female: "Women" };

const money = (cents: number) => formatPrice(cents / 100);
const firstName = (name: string) => name.trim().split(/\s+/)[0] || name;

function longDate(value: string | Date | null | undefined): string {
  const date = value ? new Date(value) : new Date();
  return date.toLocaleDateString("en-US", {
    timeZone: "America/New_York",
    month: "long",
    day: "numeric",
    year: "numeric",
  });
}

function dateTime(value: string | Date | null | undefined): string {
  const date = value ? new Date(value) : new Date();
  return date.toLocaleString("en-US", {
    timeZone: "America/New_York",
    dateStyle: "medium",
    timeStyle: "short",
  }) + " ET";
}

function preferredStart(value: string): string {
  if (value === "asap") return "As soon as possible";
  const date = new Date(`${value}T00:00:00Z`);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleDateString("en-US", { timeZone: "UTC", month: "long", day: "numeric", year: "numeric" });
}

/** "150,000 / $3,750 mo" */
function packageShort(row: Pick<SignupRow, "impressions" | "monthly_price_cents">): string {
  return `${formatImpressions(row.impressions)} / ${money(row.monthly_price_cents)} mo`;
}

const isHttpUrl = (value: string) => /^https?:\/\//i.test(value);

// ---------------------------------------------------------------------------
// HTML building blocks (inline styles only: email clients drop <style>)
// ---------------------------------------------------------------------------

/** A table cell value: plain text, a link, or a loud flag. */
type Cell = string | { text: string; href: string } | { flag: string };
type Rows = Array<[label: string, value: Cell]>;

const CELL = "padding:8px 12px;border-bottom:1px solid #e5e7eb;font-size:14px;vertical-align:top;";
const LINK = "color:#2563eb;text-decoration:underline;word-break:break-word;overflow-wrap:anywhere;";

function cellHtml(value: Cell): string {
  if (typeof value === "string") return escapeHtml(value);
  if ("flag" in value) {
    return `<span style="display:inline-block;padding:2px 8px;border-radius:6px;background:#fef2f2;color:#b91c1c;font-weight:700;letter-spacing:0.02em;">${escapeHtml(value.flag)}</span>`;
  }
  return `<a href="${escapeHtml(value.href)}" style="${LINK}">${escapeHtml(value.text)}</a>`;
}

function cellText(value: Cell): string {
  if (typeof value === "string") return value;
  if ("flag" in value) return `*** ${value.flag} ***`;
  return value.text === value.href ? value.href : `${value.text} (${value.href})`;
}

function tableHtml(rows: Rows): string {
  const body = rows
    .map(
      ([label, value]) =>
        `<tr><td style="${CELL}color:#6b7280;width:36%;">${escapeHtml(label)}</td><td style="${CELL}color:#111827;white-space:pre-wrap;word-break:break-word;overflow-wrap:anywhere;">${cellHtml(value)}</td></tr>`,
    )
    .join("");
  return `<table role="presentation" style="width:100%;border-collapse:collapse;">${body}</table>`;
}

function sectionHtml(title: string, rows: Rows): string {
  return `<div style="padding:16px 12px 4px;font-size:12px;font-weight:700;letter-spacing:0.08em;text-transform:uppercase;color:#4f8eff;">${escapeHtml(title)}</div>${tableHtml(rows)}`;
}

function sectionText(title: string, rows: Rows): string {
  return [title.toUpperCase(), ...rows.map(([label, value]) => `${label}: ${cellText(value)}`)].join("\n");
}

function stripeLinks(ids: { customerId?: string | null; subscriptionId?: string | null; invoiceId?: string | null }): Rows {
  const base = stripeDashboardUrl();
  const rows: Rows = [];
  if (ids.customerId) rows.push(["Customer", { text: ids.customerId, href: `${base}/customers/${ids.customerId}` }]);
  if (ids.subscriptionId) {
    rows.push(["Subscription", { text: ids.subscriptionId, href: `${base}/subscriptions/${ids.subscriptionId}` }]);
  }
  if (ids.invoiceId) rows.push(["Invoice", { text: ids.invoiceId, href: `${base}/invoices/${ids.invoiceId}` }]);
  return rows;
}

// ---------------------------------------------------------------------------
// Client confirmation
// ---------------------------------------------------------------------------

const NEXT_STEPS = [
  "Confirmation. That's this email, so keep it for your records.",
  "We review your commercial and targeting.",
  "We confirm your launch date with you.",
];

function creativeNote(row: SignupRow): string {
  return row.creative_status === "need"
    ? "You told us you need a commercial. We'll reach out soon to talk it through with you."
    : "We'll review the commercial you sent and let you know if anything needs to change.";
}

/**
 * The partner line (plan 5.3), word for word as in the Terms of Service.
 * Needs attorney review before it ships; change it only to the approved wording.
 */
export const PARTNER_LINE =
  "You may sign up through an authorized Dioshift partner. Your agreement is with Dioshift LLC. Partners can't change these Terms or promise results.";

/** The team and rep a client signed up through, for their confirmation email. */
export interface ClientPartner {
  teamName: string;
  /** Null when the client has no active rep (team only). */
  rep: { name: string; email: string; phone: string | null } | null;
}

/** "Mike Smith, Saga, mike@saga.com, (614) 555-0142", or "Saga" with no active rep. Null when there's nothing to name. */
export function partnerContactLine(partner: ClientPartner): string | null {
  const team = hasOwnTeamName(partner.teamName) ? partner.teamName : null;
  if (!partner.rep) return team;
  return [partner.rep.name, team, partner.rep.email, partner.rep.phone?.trim() || null].filter(Boolean).join(", ");
}

export function renderClientConfirmation(row: SignupRow, partner: ClientPartner | null = null) {
  const subject = "You're signed up for Dioshift Streaming TV";
  const startDate = longDate(row.paid_at);
  const summary: Rows = [
    ["Business", row.business_name],
    ["Package", `${formatImpressions(row.impressions)} impressions / month`],
    ["Monthly price", `${money(row.monthly_price_cents)} / month`],
    ["Billing", `Monthly, starting today (${startDate})`],
  ];
  if (row.creative_status === "have" && row.creative_link && isHttpUrl(row.creative_link)) {
    summary.push(["Your commercial", { text: row.creative_link, href: row.creative_link }]);
  }
  const partnerContact = partner ? partnerContactLine(partner) : null;
  if (partner && partnerContact) summary.push([partner.rep ? "Your rep" : "Your team", partnerContact]);

  const name = firstName(row.contact_name);
  const intro = `Thanks for signing up ${row.business_name} for Dioshift Streaming TV. ${
    row.creative_status === "need"
      ? "Next, we'll work with you on your commercial, then put it on the biggest screen in your customers' homes."
      : "Your commercial is headed for the biggest screen in your customers' homes."
  }`;
  const help = "Need to make a change? Just reply to this email. Cancel anytime. We ask for 30 days' notice.";

  const html = layout({
    heading: "You're signed up",
    body: `
      <div style="padding:8px 12px 4px;">
        <p style="${P}">Hi ${escapeHtml(name)},</p>
        <p style="${P}">${escapeHtml(intro)}</p>
      </div>
      ${tableHtml(summary)}
      <div style="padding:20px 12px 4px;">
        <div style="font-size:15px;font-weight:700;color:#111827;margin-bottom:10px;">What happens next</div>
        <ol style="margin:0 0 14px;padding-left:22px;font-size:15px;line-height:1.7;color:#111827;">
          ${NEXT_STEPS.map((step) => `<li>${escapeHtml(step)}</li>`).join("")}
        </ol>
        <p style="${P}">${escapeHtml(creativeNote(row))}</p>
        <p style="${P}margin-bottom:0;">${escapeHtml(help)}</p>
        ${partner ? `<p style="${P}margin:14px 0 0;font-size:13px;color:#6b7280;">${escapeHtml(PARTNER_LINE)}</p>` : ""}
      </div>`,
    footer: `You're billed ${escapeHtml(money(row.monthly_price_cents))} each month on the same date you signed up.`,
  });

  const text = [
    `Hi ${name},`,
    "",
    intro,
    "",
    ...summary.map(([label, value]) => `${label}: ${cellText(value)}`),
    "",
    "What happens next",
    ...NEXT_STEPS.map((step, i) => `${i + 1}. ${step}`),
    "",
    creativeNote(row),
    "",
    help,
    ...(partner ? ["", PARTNER_LINE] : []),
  ].join("\n");

  return { subject, html, text };
}

// ---------------------------------------------------------------------------
// Admin notification
// ---------------------------------------------------------------------------

function adminSections(row: SignupRow, soldBy: string | null): Array<[string, Rows]> {
  const pkg = getPackageById(row.package_id);
  const website: Cell = row.website
    ? isHttpUrl(row.website)
      ? { text: row.website, href: row.website }
      : row.website
    : "Not provided";

  const commercial: Rows =
    row.creative_status === "need"
      ? [
          ["Status", { flag: "NEEDS CREATIVE" }],
          ["Notes", row.creative_notes || "None"],
        ]
      : [
          ["Status", "Has a commercial"],
          [
            "Link",
            row.creative_link
              ? isHttpUrl(row.creative_link)
                ? { text: row.creative_link, href: row.creative_link }
                : row.creative_link
              : "Missing",
          ],
          ["Specs confirmed", row.creative_specs_confirmed ? "Yes" : "No"],
        ];

  return [
    [
      "Package",
      [
        ...(soldBy ? ([["Sold by", soldBy]] as Rows) : []),
        ["Package", pkg ? `${pkg.label} (${row.package_id})` : row.package_id],
        ["Impressions", `${formatImpressions(row.impressions)} / month`],
        ["Monthly price", money(row.monthly_price_cents)],
        ["CPM", money(row.cpm_cents)],
        ["Status", row.status],
        ["Paid", dateTime(row.paid_at)],
        ["Signed up", dateTime(row.created_at)],
        ["Terms accepted", dateTime(row.terms_accepted_at)],
        ["Terms version", row.terms_version ?? "Not recorded"],
        ...(row.terms_accepted_name ? ([["Terms signed as", row.terms_accepted_name]] as Rows) : []),
        ["Signup ID", row.id],
      ],
    ],
    [
      "Business",
      [
        ["Business name", row.business_name],
        ["Contact", row.contact_name],
        ["Email", { text: row.email, href: `mailto:${row.email}` }],
        ["Phone", { text: row.phone, href: `tel:${row.phone.replace(/[^\d+]/g, "")}` }],
        ["Website", website],
        ["Category", row.business_category],
        ["Location", `${row.business_city}, ${row.business_state} ${row.business_zip}`],
      ],
    ],
    [
      "Targeting",
      [
        ["Area type", AREA_TYPES[row.service_area_type] ?? row.service_area_type],
        ["Area", row.service_area_details],
        ...(row.radius_miles != null ? ([["Radius", `${row.radius_miles} miles`]] as Rows) : []),
        ["Ages", row.target_age_ranges.join(", ")],
        ["Gender", GENDERS[row.target_gender] ?? row.target_gender],
        ["Household income", row.target_household_income || "Any"],
        ["Interests", row.target_interests || "None given"],
        ["Preferred start", preferredStart(row.preferred_start)],
      ],
    ],
    ["Commercial", commercial],
    ["Notes", [["Additional notes", row.additional_notes || "None"]]],
    [
      "Stripe",
      [
        ...stripeLinks({ customerId: row.stripe_customer_id, subscriptionId: row.stripe_subscription_id }),
        ...(row.stripe_checkout_session_id ? ([["Checkout session", row.stripe_checkout_session_id]] as Rows) : []),
      ],
    ],
  ];
}

export function renderAdminNotification(row: SignupRow, soldBy: string | null = null) {
  const subject = `New Streaming TV signup: ${row.business_name} (${packageShort(row)})`;
  const sections = adminSections(row, soldBy);
  const needsCreative = row.creative_status === "need";

  const html = layout({
    heading: "New Streaming TV signup",
    body: sections.map(([title, rows]) => sectionHtml(title, rows)).join(""),
    footer: `Reply to this email to reach ${escapeHtml(row.contact_name)} directly.${
      needsCreative ? " <strong style=\"color:#b91c1c;\">This client needs a commercial.</strong>" : ""
    }`,
  });

  const text = [
    "New Streaming TV signup",
    ...(needsCreative ? ["", "*** NEEDS CREATIVE: this client needs a commercial ***"] : []),
    "",
    sections.map(([title, rows]) => sectionText(title, rows)).join("\n\n"),
    "",
    `Reply to this email to reach ${row.contact_name} directly.`,
  ].join("\n");

  return { subject, html, text };
}

/**
 * Sends the client confirmation and the admin notification for a newly paid
 * signup. Each is attempted even if the other fails; throws afterward if
 * either failed. With a partner, the client's confirmation names their rep,
 * adds the partner line, and replies go to the rep and Dioshift.
 */
export async function sendSignupEmails(
  row: SignupRow,
  extras: { partner?: ClientPartner | null; soldBy?: string | null } = {},
): Promise<void> {
  assertEmailConfigured();
  const admins = notifyEmails();
  const partner = extras.partner ?? null;
  const client = renderClientConfirmation(row, partner);
  const admin = renderAdminNotification(row, extras.soldBy ?? null);
  const clientReplyTo = partner?.rep ? [partner.rep.email, admins[0]] : admins[0];

  const results = await Promise.allSettled([
    send({ to: [row.email], replyTo: clientReplyTo, ...client }),
    send({ to: admins, replyTo: row.email, ...admin }),
  ]);
  const failures = results.flatMap((r, i) =>
    r.status === "rejected" ? [`${i === 0 ? "client confirmation" : "admin notification"}: ${String(r.reason)}`] : [],
  );
  if (failures.length > 0) throw new Error(`Signup ${row.id} email failures. ${failures.join(" | ")}`);
}

// ---------------------------------------------------------------------------
// Admin notices from the webhook
// ---------------------------------------------------------------------------

function notice({ heading, lead, rows, footer }: { heading: string; lead: string; rows: Rows; footer: string }) {
  return {
    html: layout({
      heading,
      body: `<div style="padding:8px 12px 4px;"><p style="${P}">${escapeHtml(lead)}</p></div>${tableHtml(rows)}`,
      footer: escapeHtml(footer),
    }),
    text: [heading, "", lead, "", ...rows.map(([label, value]) => `${label}: ${cellText(value)}`), "", footer].join("\n"),
  };
}

type NoticeSignup = Pick<
  SignupRow,
  "id" | "business_name" | "contact_name" | "email" | "impressions" | "monthly_price_cents"
>;

function signupRows(signup: NoticeSignup | null, businessName: string): Rows {
  if (!signup) return [["Business", businessName]];
  return [
    ["Business", signup.business_name],
    ["Contact", signup.contact_name],
    ["Email", { text: signup.email, href: `mailto:${signup.email}` }],
    ["Package", packageShort(signup)],
    ["Signup ID", signup.id],
  ];
}

export async function sendSubscriptionCanceledNotice(input: {
  signup: NoticeSignup | null;
  businessName: string;
  customerId: string | null;
  subscriptionId: string;
  canceledAt: Date;
  soldBy?: string | null;
}): Promise<void> {
  assertEmailConfigured();
  const business = input.signup?.business_name ?? input.businessName;
  const { html, text } = notice({
    heading: "Subscription canceled",
    lead: `The Streaming TV subscription for ${business} was canceled. The signup is now marked canceled.`,
    rows: [
      ...signupRows(input.signup, business),
      ...(input.soldBy ? ([["Sold by", input.soldBy]] as Rows) : []),
      ["Canceled", dateTime(input.canceledAt)],
      ...stripeLinks({ customerId: input.customerId, subscriptionId: input.subscriptionId }),
    ],
    footer: "Sent automatically by the Stripe webhook.",
  });
  const admins = notifyEmails();
  await send({
    to: admins,
    replyTo: input.signup?.email ?? admins[0],
    subject: `Subscription canceled: ${business}`,
    html,
    text,
  });
}

// ---------------------------------------------------------------------------
// Failed and recovered renewal payments (client + admin)
// ---------------------------------------------------------------------------

/** The invoice details the payment emails need, pulled from a Stripe invoice event. */
export interface PaymentInvoice {
  invoiceId: string | null;
  /** amount_due for a failure, amount_paid for a recovery. */
  amountCents: number;
  /** Stripe's hosted page where the client can pay with a new card. */
  hostedInvoiceUrl: string | null;
  attemptCount?: number;
  nextAttempt?: Date | null;
}

/** How the client email went, shown on the matching admin email. */
type ClientEmailResult = { ok: true } | { ok: false; error: string };

const BUTTON =
  "display:inline-block;padding:13px 26px;border-radius:999px;background:#4f8eff;color:#ffffff;" +
  "font-size:15px;font-weight:700;text-decoration:none;";

function buttonHtml(text: string, href: string): string {
  return `<div style="padding:8px 12px 18px;"><a href="${escapeHtml(href)}" style="${BUTTON}">${escapeHtml(text)}</a></div>`;
}

function paragraphsHtml(paragraphs: string[]): string {
  return `<div style="padding:8px 12px 4px;">${paragraphs.map((p) => `<p style="${P}">${escapeHtml(p)}</p>`).join("")}</div>`;
}

/** Red banner for the one line an admin must not miss. */
function alertHtml(text: string): string {
  return `<div style="margin:8px 12px 12px;padding:12px 14px;border-radius:8px;background:#fef2f2;border:1px solid #fecaca;color:#b91c1c;font-size:15px;font-weight:700;line-height:1.5;">${escapeHtml(text)}</div>`;
}

/** Only an https link goes on the button. */
const safePayUrl = (inv: PaymentInvoice) =>
  inv.hostedInvoiceUrl && /^https:\/\//i.test(inv.hostedInvoiceUrl) ? inv.hostedInvoiceUrl : null;

function clientSummary(row: SignupRow, amountLabel: string, amountCents: number): Rows {
  return [
    ["Business", row.business_name],
    ["Package", `${formatImpressions(row.impressions)} impressions / month`],
    [amountLabel, money(amountCents)],
  ];
}

function clientEmail({
  heading,
  before,
  summary,
  button,
  after,
  footer,
}: {
  heading: string;
  before: string[];
  summary: Rows;
  button?: { text: string; href: string };
  after: string[];
  footer: string;
}) {
  const html = layout({
    heading,
    body: [
      paragraphsHtml(before),
      tableHtml(summary),
      `<div style="height:14px;"></div>`,
      button ? buttonHtml(button.text, button.href) : "",
      paragraphsHtml(after),
    ].join(""),
    footer: escapeHtml(footer),
  });
  const text = [
    ...before.flatMap((p) => [p, ""]),
    ...summary.map(([label, value]) => `${label}: ${cellText(value)}`),
    "",
    ...(button ? [`${button.text}: ${button.href}`, ""] : []),
    ...after.flatMap((p) => [p, ""]),
    footer,
  ].join("\n");
  return { html, text };
}

function adminEmail({ heading, alert, lead, rows }: { heading: string; alert: string; lead: string; rows: Rows }) {
  const footer = "Sent automatically by the Stripe webhook.";
  const html = layout({
    heading,
    body: `${alertHtml(alert)}${paragraphsHtml([lead])}${tableHtml(rows)}`,
    footer: escapeHtml(footer),
  });
  const text = [
    heading,
    "",
    `*** ${alert} ***`,
    "",
    lead,
    "",
    ...rows.map(([label, value]) => `${label}: ${cellText(value)}`),
    "",
    footer,
  ].join("\n");
  return { html, text };
}

function adminPackageRows(row: SignupRow, soldBy: string | null): Rows {
  const pkg = getPackageById(row.package_id);
  return [
    ["Business", row.business_name],
    ...(soldBy ? ([["Sold by", soldBy]] as Rows) : []),
    ["Package", `${pkg ? `${pkg.label}, ` : ""}${packageShort(row)}`],
  ];
}

function adminContactRows(row: SignupRow): Rows {
  return [
    ["Contact", row.contact_name],
    ["Email", { text: row.email, href: `mailto:${row.email}` }],
    ["Phone", { text: row.phone, href: `tel:${row.phone.replace(/[^\d+]/g, "")}` }],
  ];
}

function clientEmailCell(result: ClientEmailResult, sentText: string): Cell {
  return result.ok ? sentText : { flag: `NOT SENT. Contact the client directly. (${result.error})` };
}

export function renderClientPaymentFailed(row: SignupRow, inv: PaymentInvoice) {
  const payUrl = safePayUrl(inv);
  const resume = "Once your payment goes through, your campaign picks back up and you still get this month's full impressions.";
  const { html, text } = clientEmail({
    heading: "Your payment didn't go through",
    before: [
      `Hi ${firstName(row.contact_name)},`,
      `This month's payment for your Dioshift Streaming TV plan didn't go through, so we've paused the campaign for ${row.business_name} for now. Ads only run on paid months.`,
    ],
    summary: clientSummary(row, "Amount due", inv.amountCents),
    button: payUrl ? { text: "Update payment", href: payUrl } : undefined,
    after: payUrl
      ? [`Use the link above to pay with an updated card. ${resume}`, "Questions? Just reply to this email."]
      : [`Reply to this email and we'll help you update your card. ${resume}`],
    footer: `You're getting this because ${row.business_name} has a Dioshift Streaming TV plan.`,
  });
  return { subject: "Action needed: update your payment for Dioshift", html, text };
}

export function renderAdminPaymentFailed(row: SignupRow, inv: PaymentInvoice, client: ClientEmailResult, soldBy: string | null = null) {
  const payUrl = safePayUrl(inv);
  const { html, text } = adminEmail({
    heading: "Payment failed",
    alert: "Pause this campaign until payment clears.",
    lead: `A renewal payment for ${row.business_name} didn't go through. The signup is now marked past_due. You'll get a "Payment recovered" email when it's paid.`,
    rows: [
      ...adminPackageRows(row, soldBy),
      ["Amount due", money(inv.amountCents)],
      ...adminContactRows(row),
      ...(inv.attemptCount ? ([["Attempt", String(inv.attemptCount)]] as Rows) : []),
      ["Next automatic retry", inv.nextAttempt ? dateTime(inv.nextAttempt) : "None scheduled"],
      [
        "Client email",
        clientEmailCell(client, payUrl ? "Sent, with a link to pay" : "Sent, asking them to reply (invoice had no payment link)"),
      ],
      ...(payUrl ? ([["Client payment link", { text: "Hosted invoice", href: payUrl }]] as Rows) : []),
      ...stripeLinks({
        customerId: row.stripe_customer_id,
        subscriptionId: row.stripe_subscription_id,
        invoiceId: inv.invoiceId,
      }),
      ["Signup ID", row.id],
    ],
  });
  return { subject: `PAYMENT FAILED: Pause ${row.business_name} campaign now`, html, text };
}

export function renderClientPaymentRecovered(row: SignupRow, inv: PaymentInvoice) {
  const { html, text } = clientEmail({
    heading: "Your campaign is back on",
    before: [
      `Hi ${firstName(row.contact_name)},`,
      `Thanks. Your payment went through, and the campaign for ${row.business_name} is back on. You'll still get this month's full impressions.`,
    ],
    summary: clientSummary(row, "Amount paid", inv.amountCents),
    after: ["Questions? Just reply to this email."],
    footer: `You're billed ${money(row.monthly_price_cents)} each month on the same date you signed up.`,
  });
  return { subject: "Payment received. Your campaign is back on.", html, text };
}

export function renderAdminPaymentRecovered(row: SignupRow, inv: PaymentInvoice, client: ClientEmailResult, soldBy: string | null = null) {
  const { html, text } = adminEmail({
    heading: "Payment recovered",
    alert: "Resume this campaign and deliver this month's full impressions.",
    lead: `${row.business_name} paid their past due invoice. The signup is active again.`,
    rows: [
      ...adminPackageRows(row, soldBy),
      ["Amount paid", money(inv.amountCents)],
      ...adminContactRows(row),
      ["Payment failed", row.last_payment_failed_at ? dateTime(row.last_payment_failed_at) : "Unknown"],
      ["Client email", clientEmailCell(client, "Sent, confirming the campaign is back on")],
      ...stripeLinks({
        customerId: row.stripe_customer_id,
        subscriptionId: row.stripe_subscription_id,
        invoiceId: inv.invoiceId,
      }),
      ["Signup ID", row.id],
    ],
  });
  return { subject: `Payment recovered: Resume ${row.business_name} campaign`, html, text };
}

type Rendered = { subject: string; html: string; text: string };

/**
 * Sends the client email first, then the admin email (which says whether the
 * client email went out). Both are attempted; throws afterward if either failed.
 */
async function sendClientThenAdmin(
  row: SignupRow,
  renderClient: () => Rendered,
  renderAdmin: (client: ClientEmailResult) => Rendered,
  what: string,
): Promise<void> {
  assertEmailConfigured();
  const admins = notifyEmails();

  let client: ClientEmailResult;
  try {
    await send({ to: [row.email], replyTo: admins[0], ...renderClient() });
    client = { ok: true };
  } catch (err) {
    client = { ok: false, error: err instanceof Error ? err.message : String(err) };
  }

  let adminError: string | null = null;
  try {
    await send({ to: admins, replyTo: row.email, ...renderAdmin(client) });
  } catch (err) {
    adminError = err instanceof Error ? err.message : String(err);
  }

  const failures = [
    ...(client.ok ? [] : [`client email: ${client.error}`]),
    ...(adminError ? [`admin email: ${adminError}`] : []),
  ];
  if (failures.length > 0) throw new Error(`Signup ${row.id} ${what} email failures. ${failures.join(" | ")}`);
}

/** First failed renewal: tell the client how to pay, tell the admins to pause the campaign. */
export function sendPaymentFailedEmails(row: SignupRow, inv: PaymentInvoice, soldBy: string | null = null): Promise<void> {
  return sendClientThenAdmin(
    row,
    () => renderClientPaymentFailed(row, inv),
    (client) => renderAdminPaymentFailed(row, inv, client, soldBy),
    "payment failed",
  );
}

/** A past_due invoice was paid: tell the client it's back on, tell the admins to resume. */
export function sendPaymentRecoveredEmails(row: SignupRow, inv: PaymentInvoice, soldBy: string | null = null): Promise<void> {
  return sendClientThenAdmin(
    row,
    () => renderClientPaymentRecovered(row, inv),
    (client) => renderAdminPaymentRecovered(row, inv, client, soldBy),
    "payment recovered",
  );
}
