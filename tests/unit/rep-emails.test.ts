import { describe, expect, it } from "vitest";
import {
  buildClientPaidEmail,
  buildInactiveRepSignupEmail,
  buildRepCancellationScheduledEmail,
  buildRepCanceledEmail,
  buildRepMessageEmail,
  buildRepPaymentFailedEmail,
  buildRepPaymentRecoveredEmail,
  buildSignupStartedEmail,
  type BuiltEmail,
  type RepEmailClient,
} from "@/lib/emails/reps";
import { PARTNER_LINE, partnerContactLine, renderAdminNotification, renderClientConfirmation } from "@/lib/emails/signup";
import type { SignupRow } from "@/lib/signups";
import { readFileSync } from "node:fs";
import { join } from "node:path";

/* Emails 3 to 9, 12 and the changed 16 and 17, built with local stand-ins. Nothing is sent. */

const BANNED = /—|\bunlock|\belevate|\bseamless|\bleverage|game-changer|\bempower/i;
const all = (e: BuiltEmail | { subject: string; html: string; text: string }) => `${e.subject}\n${e.html}\n${e.text}`;

const CLIENT: RepEmailClient = {
  businessName: "Acme Plumbing",
  contactName: "Pat Doe",
  email: "pat@example.test",
  phone: "(614) 555-0142",
  packageId: "150k",
  impressions: 150_000,
  monthlyPriceCents: 375_000,
};
const PORTAL = "https://dioshift.com/portal";

const REP_EMAILS: Array<[string, BuiltEmail]> = [
  ["3 started", buildSignupStartedEmail(CLIENT, PORTAL)],
  ["4 paid", buildClientPaidEmail(CLIENT, PORTAL)],
  ["5 failed", buildRepPaymentFailedEmail(CLIENT, PORTAL)],
  ["6 recovered", buildRepPaymentRecoveredEmail(CLIENT, PORTAL)],
  ["7 cancel scheduled", buildRepCancellationScheduledEmail(CLIENT, "2027-01-05T17:00:00Z", PORTAL, new Date("2026-12-04T12:00:00Z"))],
  ["8 canceled", buildRepCanceledEmail(CLIENT, PORTAL)],
  ["12 inactive link", buildInactiveRepSignupEmail(CLIENT, "Mike Smith", PORTAL)],
  [
    "9 message",
    buildRepMessageEmail({ name: "Pat Doe", businessName: "Acme Plumbing", email: "pat@example.test", phone: "", message: "Call me" }, PORTAL),
  ],
];

describe("rep and team admin emails", () => {
  it("say what the plan says", () => {
    expect(REP_EMAILS[0][1].text).toContain("Acme Plumbing started signing up for Growth. They haven't paid yet.");
    expect(REP_EMAILS[1][1].text).toContain("Acme Plumbing is signed up and paid: Growth, $3,750 a month.");
    expect(REP_EMAILS[2][1].text).toContain(
      "Acme Plumbing's payment didn't go through. Their campaign is paused. You may want to reach out.",
    );
    expect(REP_EMAILS[3][1].text).toContain("Acme Plumbing paid. Their campaign is back on.");
    expect(REP_EMAILS[4][1].text).toContain("Acme Plumbing is scheduled to cancel on January 5, 2027.");
    expect(REP_EMAILS[5][1].text).toContain("Acme Plumbing's plan has ended.");
    expect(REP_EMAILS[6][1].text).toContain("Someone signed up through Mike Smith's old link. Assign them to a rep.");
    expect(REP_EMAILS[7][1].text).toContain("Call me");
  });

  it.each(REP_EMAILS)("%s: no money beyond the plan price, no Stripe, links to the portal", (_name, email) => {
    // What a reader sees: the HTML without its inline CSS (which says "margin").
    const text = `${email.subject}\n${email.html.replace(/style="[^"]*"/g, "")}\n${email.text}`;
    expect(text).not.toMatch(/wholesale|commission|share|margin|team net|\bbps\b|stripe\.com|cpm/i);
    // The only dollar amount a rep email may carry is the plan price.
    for (const amount of text.match(/\$[\d,]+(\.\d+)?/g) ?? []) expect(amount).toBe("$3,750");
    expect(email.text).toContain(PORTAL);
  });

  it.each(REP_EMAILS)("%s: follows the copy rules", (_name, email) => {
    expect(all(email)).not.toMatch(BANNED);
  });

  it("escapes what clients typed", () => {
    const email = buildSignupStartedEmail({ ...CLIENT, businessName: "<b>Acme</b> & Co" }, PORTAL);
    expect(email.html).not.toContain("<b>Acme</b>");
    expect(email.html).toContain("&lt;b&gt;Acme&lt;/b&gt; &amp; Co");
    const msg = buildRepMessageEmail({ name: "<i>x</i>", businessName: "B", email: "e@example.test", phone: "", message: "<script>" }, PORTAL);
    expect(msg.html).not.toContain("<script>");
    expect(msg.html).not.toContain("<i>x</i>");
  });
});

// ---------------------------------------------------------------------------
// Changed Dioshift emails
// ---------------------------------------------------------------------------

const ROW = {
  id: "44444444-4444-4444-8444-444444444444",
  created_at: "2026-12-04T15:00:00Z",
  updated_at: "2026-12-04T15:00:00Z",
  status: "active",
  package_id: "150k",
  impressions: 150_000,
  monthly_price_cents: 375_000,
  cpm_cents: 2500,
  business_name: "Acme Plumbing",
  contact_name: "Pat Doe",
  email: "pat@example.test",
  phone: "(614) 555-0142",
  website: null,
  business_category: "Home Services",
  business_city: "Columbus",
  business_state: "OH",
  business_zip: "43215",
  service_area_type: "radius",
  service_area_details: "15 miles around Columbus",
  radius_miles: 15,
  target_age_ranges: ["25-34"],
  target_gender: "all",
  target_household_income: null,
  target_interests: null,
  preferred_start: "asap",
  creative_status: "need",
  creative_link: null,
  creative_specs_confirmed: false,
  creative_notes: null,
  additional_notes: null,
  terms_accepted_at: "2026-12-04T15:00:00Z",
  terms_version: "2026-12-04",
  stripe_customer_id: "cus_1",
  stripe_subscription_id: "sub_1",
  stripe_checkout_session_id: "cs_1",
  paid_at: "2026-12-04T15:05:00Z",
  last_payment_failed_at: null,
  campaign_status: "not_started",
  launched_at: null,
  cancel_requested_at: null,
  cancel_effective_at: null,
  team_id: "33333333-3333-4333-8333-333333333333",
  rep_id: "11111111-1111-4111-8111-111111111111",
  attribution_source: "rep_link",
  attributed_member_id: "11111111-1111-4111-8111-111111111111",
  terms_accepted_via: "client_self",
  terms_accepted_name: "Pat Doe",
  terms_accepted_ip: "203.0.113.9",
  terms_accepted_user_agent: "Mozilla/5.0",
} as SignupRow;

describe("16. client confirmation", () => {
  const partner = { teamName: "Saga", rep: { name: "Mike Smith", email: "mike@saga.test", phone: "(614) 555-0199" } };

  it("names the rep and adds the partner line", () => {
    const email = renderClientConfirmation(ROW, partner);
    expect(email.text).toContain("Your rep: Mike Smith, Saga, mike@saga.test, (614) 555-0199");
    expect(email.text).toContain(PARTNER_LINE);
    expect(email.html).toContain("Partners can&#39;t change these Terms or promise results.");
  });

  it("matches the line in the Terms of Service word for word", () => {
    const terms = readFileSync(join(__dirname, "..", "..", "content", "legal", "terms.md"), "utf8");
    expect(terms).toContain(PARTNER_LINE);
  });

  it("with the default team name, leaves the team out", () => {
    expect(partnerContactLine({ teamName: "Team", rep: { name: "Mike Smith", email: "m@x.test", phone: null } })).toBe("Mike Smith, m@x.test");
  });

  it("with no active rep, names the team", () => {
    const email = renderClientConfirmation(ROW, { teamName: "Saga", rep: null });
    expect(email.text).toContain("Your team: Saga");
    expect(email.text).toContain(PARTNER_LINE);
  });

  it("House clients get the same email as before: no rep, no partner line", () => {
    const email = renderClientConfirmation(ROW, null);
    expect(email.text).not.toContain("Your rep");
    expect(email.text).not.toContain(PARTNER_LINE);
  });
});

describe("17. Dioshift signup notification", () => {
  it("adds Sold by and the typed name", () => {
    const email = renderAdminNotification(ROW, "Mike Smith (Saga)");
    expect(email.text).toContain("Sold by: Mike Smith (Saga)");
    expect(email.text).toContain("Terms signed as: Pat Doe");
  });
});
