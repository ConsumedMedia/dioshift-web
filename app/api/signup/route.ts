import { cookies } from "next/headers";
import { after } from "next/server";
import { logActivity } from "@/lib/admin/activity";
import { REF_COOKIE, readAttributionSafely } from "@/lib/attribution";
import { createCheckoutSession, type CheckoutSignup } from "@/lib/checkout";
import { notifySignupStarted } from "@/lib/emails/rep-notify";
import { HONEYPOT_FIELD, fieldErrors, signupSchema } from "@/lib/signup-schema";
import { findPackage, getPriceBook } from "@/lib/packages";
import { missingEnv } from "@/lib/env";
import { clientIp, rateLimit } from "@/lib/rate-limit";
import { buildSignupInsert } from "@/lib/signup-row";
import type { SignupRow } from "@/lib/signups";
import { SUPABASE_ENV, getSupabaseAdmin } from "@/lib/supabase-admin";

type Body =
  | { ok: true; checkoutUrl: string }
  // signupId is set when the row was saved but Checkout couldn't start, so the
  // form can retry payment for that same row instead of saving a duplicate.
  | { ok: false; error: string; fields?: Record<string, string>; signupId?: string };

const REQUIRED_ENV = [...SUPABASE_ENV, "STRIPE_SECRET_KEY", "SITE_URL"] as const;

const CHECKOUT_FAILED =
  "Your details are saved, but we couldn't open the payment page. Please try again in a moment.";

function json(body: Body, status = 200) {
  return Response.json(body, { status });
}

/** Columns read back after the insert: what Checkout and the rep emails need. */
const RETURNED =
  "id, email, business_name, contact_name, phone, package_id, impressions, monthly_price_cents, stripe_checkout_session_id, team_id, rep_id, attribution_source";
type InsertedSignup = CheckoutSignup &
  Pick<SignupRow, "contact_name" | "phone" | "attribution_source">;

export async function POST(request: Request) {
  const limited = await rateLimit(request, "signup");
  if (limited) return limited;

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return json({ ok: false, error: "Invalid request." }, 400);
  }
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return json({ ok: false, error: "Invalid request." }, 400);
  }

  // Honeypot: pretend it worked so bots don't learn anything, but save nothing.
  const trap = (body as Record<string, unknown>)[HONEYPOT_FIELD];
  if (typeof trap === "string" && trap.trim() !== "") {
    return json({ ok: true, checkoutUrl: "/" });
  }

  const parsed = signupSchema.safeParse(body);
  if (!parsed.success) {
    return json(
      { ok: false, error: "Please check the form and try again.", fields: fieldErrors(parsed.error) },
      400,
    );
  }
  const data = parsed.data;

  // Who sold it: the signed ds_ref cookie from a rep link, checked against
  // the database now. No cookie, a bad one, or a lookup error: House.
  const attribution = await readAttributionSafely((await cookies()).get(REF_COOKIE)?.value, "a signup");

  // Price and impressions come only from the team's price book
  // (lib/packages.ts). Anything the browser sent about price is ignored (the
  // schema strips unknown keys).
  const book = getPriceBook(attribution ? { price_book: attribution.team.priceBook } : null);
  if (!findPackage(book, data.packageId)) {
    return json({ ok: false, error: "Please choose a package.", fields: { packageId: "Choose a package." } }, 400);
  }

  // Check config before saving anything, so a misconfigured server doesn't
  // collect rows that can never reach payment.
  const missing = missingEnv(REQUIRED_ENV);
  if (missing.length > 0) {
    console.error(
      `[signup] Cannot take signups. Missing environment variable(s): ${missing.join(", ")}. ` +
        "Add them to .env.local (see .env.example) and restart the server.",
    );
    return json({ ok: false, error: "Signups are temporarily unavailable. Please try again soon." }, 500);
  }

  let row: InsertedSignup;
  try {
    // The Terms record: the typed name, the IP and the browser. The insert
    // trigger opens the first ownership record for a team signup.
    const insert = buildSignupInsert({
      data,
      attribution,
      terms: { name: data.termsName, ip: clientIp(request), userAgent: request.headers.get("user-agent") },
    });
    const { data: inserted, error } = await getSupabaseAdmin()
      .from("streaming_signups")
      .insert(insert)
      .select(RETURNED)
      .single();

    if (error || !inserted) {
      console.error("[signup] Supabase insert failed:", error);
      return json(
        { ok: false, error: "We couldn't save your signup. Please try again in a moment." },
        500,
      );
    }
    row = inserted as typeof row;
  } catch (err) {
    console.error("[signup] Unexpected error saving signup:", err);
    return json({ ok: false, error: "We couldn't save your signup. Please try again in a moment." }, 500);
  }

  // Never throws: a failed log doesn't stop the signup.
  await logActivity(row.id, "system", "signup_created", {
    package: row.package_id,
    impressions: row.impressions,
    price_cents: row.monthly_price_cents,
    team: row.team_id,
    rep: row.rep_id,
    source: row.attribution_source,
  });

  // Email 3 (or 12 for an inactive rep's link) to the rep and team admins,
  // after the response. Failures are logged only.
  if (row.team_id) {
    const signup = row;
    const oldRepName = attribution?.inactive ? attribution.member.displayName : null;
    after(() => notifySignupStarted(signup, oldRepName));
  }

  try {
    const checkoutUrl = await createCheckoutSession(row);
    return json({ ok: true, checkoutUrl });
  } catch (err) {
    // Keep the row. The form can retry payment for it via /api/signup/checkout.
    console.error(`[signup] Saved signup ${row.id} but could not create a Checkout Session:`, err);
    return json({ ok: false, error: CHECKOUT_FAILED, signupId: row.id }, 502);
  }
}
