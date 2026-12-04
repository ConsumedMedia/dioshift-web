import { NextResponse, type NextRequest } from "next/server";
import {
  REF_COOKIE,
  attributionForMember,
  canSignRefTokens,
  findMemberIdBySlug,
  refCookieOptions,
  signRefToken,
  type Attribution,
} from "@/lib/attribution";
import { findPackage, getPriceBook } from "@/lib/packages";

/*
 * Rep links (plan 4.2):
 *   /r/{slug}            "Let the client choose": the homepage, with the partner bar.
 *   /r/{slug}/{package}  /signup with that plan selected.
 *
 * Current slugs first, then retired ones, so a corrected slug's old links
 * keep working. An active member in an active team sets the ds_ref cookie
 * (last link wins). An inactive member in an active team sets it too: the
 * team is credited with no rep. An inactive team or an unknown slug sets no
 * cookie and just redirects (House), leaving any earlier cookie as it was.
 */

/** Malformed percent escapes become "" (an unknown slug or package) instead of an error. */
function safeDecode(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return "";
  }
}

export async function GET(request: NextRequest, ctx: RouteContext<"/r/[slug]/[[...package]]">) {
  const { slug, package: rest } = await ctx.params;

  let attribution: Attribution | null = null;
  try {
    const memberId = await findMemberIdBySlug(safeDecode(slug));
    attribution = memberId ? await attributionForMember(memberId) : null;
  } catch (err) {
    // The visitor still gets where they were going, as House.
    console.error(`[rep-link] Could not look up /r/${slug}. Redirecting without attribution:`, err);
  }

  const book = getPriceBook(attribution ? { price_book: attribution.team.priceBook } : null);
  const pkg = rest?.length === 1 ? findPackage(book, safeDecode(rest[0]).toLowerCase()) : undefined;
  const target = pkg ? `/signup?package=${encodeURIComponent(pkg.id)}` : "/";

  const response = NextResponse.redirect(new URL(target, request.url), 307);
  response.headers.set("Cache-Control", "private, no-store");
  response.headers.set("X-Robots-Tag", "noindex");

  if (attribution && canSignRefTokens()) {
    try {
      const token = await signRefToken({ mid: attribution.member.id, src: "link" });
      response.cookies.set(REF_COOKIE, token, refCookieOptions());
    } catch (err) {
      console.error(`[rep-link] Could not sign the attribution cookie for /r/${slug}:`, err);
    }
  }
  return response;
}
