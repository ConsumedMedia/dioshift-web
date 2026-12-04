import { describe, expect, it } from "vitest";
import type Stripe from "stripe";
import { filterClients, parseClientsQuery, clientsQueryString } from "@/lib/admin/clients-query";
import type { Attribution } from "@/lib/attribution";
import { commissionBaseCents, invoiceTaxCents, ourInvoice, paymentRefsFrom, periodMonthOf } from "@/lib/payments";
import { getPriceBook } from "@/lib/packages";
import { CHOOSE_PACKAGE, repLinkPath, repLinkUrl } from "@/lib/rep-links";
import { signupSchema } from "@/lib/signup-schema";
import { USER_AGENT_MAX, buildSignupInsert } from "@/lib/signup-row";
import type { SignupRow } from "@/lib/signups";
import { eventMatchesMode, stripeKeyMode } from "@/lib/stripe-mode";
import { partnerBarText, repLineText, soldByLabel } from "@/lib/teams/names";
import { ownerRecipients, type Owner } from "@/lib/teams/owners";

/* Stage 2 pure logic, with local stand-ins only. No database, Stripe or email. */

const TEAM = "33333333-3333-4333-8333-333333333333";
const MIKE = "11111111-1111-4111-8111-111111111111";

describe("partner bar and rep line wording (plan 4.5)", () => {
  it("names the rep and the team", () => {
    expect(partnerBarText({ repName: "Mike Smith", teamName: "Saga", inactive: false })).toBe("You're working with Mike Smith, Saga");
    expect(repLineText({ repName: "Mike Smith", teamName: "Saga", inactive: false })).toBe("Your rep: Mike Smith, Saga");
  });

  it("just the rep while the team still has the default name", () => {
    expect(partnerBarText({ repName: "Mike Smith", teamName: "Team", inactive: false })).toBe("You're working with Mike Smith");
    expect(repLineText({ repName: "Mike Smith", teamName: "Team", inactive: false })).toBe("Your rep: Mike Smith");
  });

  it("an inactive rep shows the team only", () => {
    expect(partnerBarText({ repName: "Mike Smith", teamName: "Saga", inactive: true })).toBe("Your team: Saga");
    expect(repLineText({ repName: "Mike Smith", teamName: "Saga", inactive: true })).toBe("Your team: Saga");
    expect(partnerBarText({ repName: "Mike Smith", teamName: "Team", inactive: true })).toBeNull();
  });

  it("Sold by for Dioshift", () => {
    expect(soldByLabel({ teamName: "Saga", repName: "Mike Smith" })).toBe("Mike Smith (Saga)");
    expect(soldByLabel({ teamName: "Saga", repName: null })).toBe("Saga, no rep");
    expect(soldByLabel({ teamName: null, repName: null })).toBe("House");
  });
});

describe("Stripe mode guard (plan 5.4)", () => {
  it("reads the mode from the key", () => {
    expect(stripeKeyMode("sk_live_abc")).toBe("live");
    expect(stripeKeyMode("rk_live_abc")).toBe("live");
    expect(stripeKeyMode("sk_test_abc")).toBe("test");
    expect(stripeKeyMode(" rk_test_abc ")).toBe("test");
    expect(stripeKeyMode("pk_live_abc")).toBeNull();
    expect(stripeKeyMode("")).toBeNull();
    expect(stripeKeyMode(undefined)).toBeNull();
  });

  it("an event from the other mode doesn't match", () => {
    expect(eventMatchesMode(true, "live")).toBe(true);
    expect(eventMatchesMode(false, "test")).toBe(true);
    expect(eventMatchesMode(true, "test")).toBe(false);
    expect(eventMatchesMode(false, "live")).toBe(false);
  });
});

describe("payment records (plan 5.4)", () => {
  it("tax is the sum of total_taxes, and the base excludes it", () => {
    const invoice = { total_taxes: [{ amount: 125 }, { amount: 75 }] } as Pick<Stripe.Invoice, "total_taxes">;
    expect(invoiceTaxCents(invoice)).toBe(200);
    expect(invoiceTaxCents({ total_taxes: null })).toBe(0);
    expect(invoiceTaxCents({ total_taxes: [] })).toBe(0);
    expect(commissionBaseCents(375_000, 0)).toBe(375_000);
    expect(commissionBaseCents(395_000, 20_000)).toBe(375_000);
    expect(commissionBaseCents(100, 500)).toBe(0);
  });

  it("the period month is the month of paid_at in New York", () => {
    expect(periodMonthOf(new Date("2026-12-15T12:00:00Z"))).toBe("2026-12-01");
    // 11:30 PM on November 30 in New York is already December in UTC.
    expect(periodMonthOf(new Date("2026-12-01T04:30:00Z"))).toBe("2026-11-01");
    expect(periodMonthOf(new Date("2027-01-01T05:00:00Z"))).toBe("2027-01-01");
  });

  it("takes the payment intent and charge from the paid default payment", () => {
    const payments = [
      { status: "canceled", is_default: false, payment: { type: "payment_intent", payment_intent: "pi_old" } },
      { status: "paid", is_default: true, payment: { type: "payment_intent", payment_intent: { id: "pi_1" }, charge: "ch_1" } },
    ] as unknown as Stripe.InvoicePayment[];
    expect(paymentRefsFrom(payments)).toEqual({ paymentIntentId: "pi_1", chargeId: "ch_1" });
    expect(paymentRefsFrom([])).toEqual({ paymentIntentId: null, chargeId: null });
  });

  it("only invoices on our subscriptions count", () => {
    const ours = {
      parent: { subscription_details: { subscription: "sub_1", metadata: { source: "streaming_signup", signup_id: MIKE } } },
    } as unknown as Stripe.Invoice;
    const theirs = { parent: { subscription_details: { subscription: "sub_2", metadata: { source: "saas" } } } } as unknown as Stripe.Invoice;
    expect(ourInvoice(ours)).toEqual({ subscriptionId: "sub_1", signupId: MIKE });
    expect(ourInvoice(theirs)).toBeNull();
    expect(ourInvoice({ parent: null } as Stripe.Invoice)).toBeNull();
  });
});

const FORM = {
  packageId: "150k",
  businessName: "Acme Plumbing",
  contactName: "Pat Doe",
  email: "Pat@Example.test",
  phone: "614 555 0142",
  website: "",
  businessCategory: "Home Services",
  businessCategoryOther: "",
  businessCity: "Columbus",
  businessState: "OH",
  businessZip: "43215",
  serviceAreaType: "radius",
  serviceAreaDetails: "",
  radiusMiles: "15",
  targetAgeRanges: ["25-34"],
  targetGender: "all",
  targetHouseholdIncome: "",
  targetInterests: "",
  preferredStart: "asap",
  creativeStatus: "need",
  creativeLink: "",
  creativeSpecsConfirmed: false,
  creativeNotes: "",
  additionalNotes: "",
  termsAccepted: true,
  termsName: "Pat Doe",
};

function attributionFor(inactive: boolean): Attribution {
  return {
    member: { id: MIKE, teamId: TEAM, displayName: "Mike Smith", email: "m@example.test", phone: null, role: "rep", slug: "mike-smith", active: !inactive },
    team: { id: TEAM, name: "Saga", priceBook: "standard" },
    invite: null,
    inactive,
  };
}

describe("signup: typed full name (plan 5.1)", () => {
  it("is required for every signup, 2 to 100 characters", () => {
    expect(signupSchema.safeParse(FORM).success).toBe(true);
    for (const termsName of ["", " ", "P", "x".repeat(101)]) {
      const result = signupSchema.safeParse({ ...FORM, termsName });
      expect(result.success, JSON.stringify(termsName)).toBe(false);
    }
    const { termsName: _omit, ...withoutName } = FORM;
    void _omit;
    expect(signupSchema.safeParse(withoutName).success).toBe(false);
  });
});

describe("signup row (plan 4.6 and 5.1)", () => {
  const data = signupSchema.parse(FORM);
  const terms = { name: " Pat Doe ", ip: "203.0.113.9", userAgent: "Mozilla/5.0" };

  it("House: no team or rep, client_self Terms record", () => {
    const row = buildSignupInsert({ data, attribution: null, terms, now: new Date("2026-12-04T15:00:00Z") });
    expect(row).toMatchObject({
      team_id: null,
      rep_id: null,
      attribution_source: "house",
      attributed_member_id: null,
      terms_accepted_via: "client_self",
      terms_accepted_name: "Pat Doe",
      terms_accepted_ip: "203.0.113.9",
      terms_accepted_user_agent: "Mozilla/5.0",
      terms_accepted_at: "2026-12-04T15:00:00.000Z",
      email: "pat@example.test",
      package_id: "150k",
    });
  });

  it("price comes from the price book, never the form", () => {
    const book = getPriceBook(null);
    const row = buildSignupInsert({ data: { ...data, packageId: "150k" }, attribution: attributionFor(false), terms });
    expect(row.monthly_price_cents).toBe(375_000);
    expect(row.cpm_cents).toBe(book.cpm * 100);
    expect(row.impressions).toBe(150_000);
  });

  it("through a rep link: the team and rep", () => {
    expect(buildSignupInsert({ data, attribution: attributionFor(false), terms })).toMatchObject({
      team_id: TEAM,
      rep_id: MIKE,
      attribution_source: "rep_link",
      attributed_member_id: MIKE,
    });
  });

  it("through an inactive rep's link: the team, no rep", () => {
    expect(buildSignupInsert({ data, attribution: attributionFor(true), terms })).toMatchObject({
      team_id: TEAM,
      rep_id: null,
      attribution_source: "inactive_rep_link",
      attributed_member_id: MIKE,
    });
  });

  it("an unknown IP is stored as null, and the browser is trimmed to 500 characters", () => {
    const row = buildSignupInsert({ data, attribution: null, terms: { name: "Pat Doe", ip: "unknown", userAgent: "x".repeat(900) } });
    expect(row.terms_accepted_ip).toBeNull();
    expect((row.terms_accepted_user_agent as string).length).toBe(USER_AGENT_MAX);
  });
});

describe("rep links (plan 4.1)", () => {
  it("are built from the slug, never typed", () => {
    expect(repLinkPath("mike-smith")).toBe("/r/mike-smith");
    expect(repLinkPath("mike-smith", "150k")).toBe("/r/mike-smith/150k");
    expect(repLinkUrl("https://dioshift.com/", "mike-smith", "150k")).toBe("https://dioshift.com/r/mike-smith/150k");
    expect(repLinkUrl("https://dioshift.com", "mike-smith", null)).toBe("https://dioshift.com/r/mike-smith");
    expect(CHOOSE_PACKAGE).toBe("choose");
  });
});

describe("rep email recipients", () => {
  const owner = (over: Partial<Owner> = {}): Owner => ({
    team: { id: TEAM, name: "Saga", active: true },
    rep: { id: MIKE, displayName: "Mike Smith", email: "mike@example.test", phone: null, active: true },
    teamAdmins: [
      { id: "a1", email: "ta1@example.test", displayName: "TA 1" },
      { id: "a2", email: "ta2@example.test", displayName: "TA 2" },
    ],
    ...over,
  });

  it("the rep, with the team admins copied", () => {
    expect(ownerRecipients(owner())).toEqual({ to: ["mike@example.test"], cc: ["ta1@example.test", "ta2@example.test"] });
  });

  it("a team admin who is the client's rep gets it once", () => {
    const o = owner({ rep: { id: "a1", displayName: "TA 1", email: "ta1@example.test", phone: null, active: true } });
    expect(ownerRecipients(o)).toEqual({ to: ["ta1@example.test"], cc: ["ta2@example.test"] });
  });

  it("no rep or an inactive rep: the team admins", () => {
    expect(ownerRecipients(owner({ rep: null }))).toEqual({ to: ["ta1@example.test", "ta2@example.test"], cc: [] });
    const inactive = owner({ rep: { id: MIKE, displayName: "Mike Smith", email: "mike@example.test", phone: null, active: false } });
    expect(ownerRecipients(inactive)?.to).not.toContain("mike@example.test");
  });

  it("House or a team that's off: nobody", () => {
    expect(ownerRecipients(null)).toBeNull();
    expect(ownerRecipients(owner({ team: { id: TEAM, name: "Saga", active: false } }))).toBeNull();
    expect(ownerRecipients(owner({ rep: null, teamAdmins: [] }))).toBeNull();
  });
});

describe("admin clients: Team and Rep filters (CSV uses the same query)", () => {
  const row = (id: string, team_id: string | null, rep_id: string | null) =>
    ({
      id,
      team_id,
      rep_id,
      created_at: `2026-12-0${id}T00:00:00Z`,
      business_name: `Biz ${id}`,
      contact_name: "",
      email: "",
      phone: "",
      status: "active",
      campaign_status: "not_started",
      creative_status: "have",
      monthly_price_cents: 1,
    }) as unknown as SignupRow;
  const rows = [row("1", null, null), row("2", TEAM, MIKE), row("3", TEAM, null)];
  const ids = (q: Record<string, string>) => filterClients(rows, parseClientsQuery(q)).map((r) => r.id).sort();

  it("filters by House, team, rep and 'Team, no rep'", () => {
    expect(ids({ team: "house" })).toEqual(["1"]);
    expect(ids({ team: TEAM })).toEqual(["2", "3"]);
    expect(ids({ rep: MIKE })).toEqual(["2"]);
    expect(ids({ rep: "none" })).toEqual(["3"]);
    expect(ids({})).toEqual(["1", "2", "3"]);
  });

  it("ignores bad values and keeps good ones in the URL", () => {
    expect(parseClientsQuery({ team: "nope", rep: "x" })).toMatchObject({ team: undefined, rep: undefined });
    expect(clientsQueryString(parseClientsQuery({ team: "house", rep: "none" }))).toBe("?team=house&rep=none");
  });
});
