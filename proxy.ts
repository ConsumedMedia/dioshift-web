import { NextResponse, type NextRequest } from "next/server";
import { ADMIN_COOKIE, PORTAL_COOKIE, verifyPortalToken, verifySessionToken } from "@/lib/auth/session-token";
import { getPublishedIndustry } from "@/lib/industries";

export const config = {
  matcher: [
    "/industries/:slug",
    "/admin/:path*",
    "/api/admin/:path*",
    "/portal/:path*",
    "/api/portal/:path*",
    "/login",
    "/login/:path*",
    "/r/:path*",
  ],
};

export async function proxy(request: NextRequest) {
  const { pathname } = request.nextUrl;
  if (pathname === "/admin" || pathname.startsWith("/admin/") || pathname.startsWith("/api/admin/")) {
    return adminGate(request);
  }
  if (pathname === "/portal" || pathname.startsWith("/portal/") || pathname.startsWith("/api/portal/")) {
    return portalGate(request);
  }
  if (pathname === "/login" || pathname.startsWith("/login/")) {
    return privateHeaders(NextResponse.next());
  }
  // Rep links (app/r): never indexed, no referrer leaves the site. The route sets the cookie.
  if (pathname === "/r" || pathname.startsWith("/r/")) {
    return privateHeaders(NextResponse.next());
  }
  return industry404(request);
}

/*
 * Real 404 status for industry pages that don't exist or aren't published.
 *
 * With Cache Components the page's own notFound() runs after the static
 * shell has started streaming, so the status stays 200 (a "soft 404" with
 * a noindex tag). Checking the slug here, before rendering starts, is the
 * approach the Next.js docs recommend for a true 404. The page still calls
 * notFound() as a backstop.
 */
function industry404(request: NextRequest) {
  const slug = request.nextUrl.pathname.split("/")[2] ?? "";
  if (getPublishedIndustry(decodeURIComponent(slug))) return NextResponse.next();
  return NextResponse.rewrite(new URL("/_not-found", request.url), { status: 404 });
}

/** Never indexed, and no referrer ever leaves the site. */
function privateHeaders(response: NextResponse): NextResponse {
  response.headers.set("X-Robots-Tag", "noindex, nofollow");
  // same-origin, not no-referrer: no referrer ever leaves the site, but the
  // browser still sends a real Origin on our own POSTs. With no-referrer,
  // Chromium sends "Origin: null" and Next.js rejects every Server Action.
  response.headers.set("Referrer-Policy", "same-origin");
  return response;
}

/** The old admin sign-in URLs, now one shared /login. Emailed links already out keep working. */
function oldAdminSignInRedirect(request: NextRequest): NextResponse | null {
  const { pathname, search } = request.nextUrl;
  if (pathname === "/admin/login") return NextResponse.redirect(new URL("/login", request.url));
  if (pathname === "/admin/auth/confirm") return NextResponse.redirect(new URL(`/login/confirm${search}`, request.url));
  return null;
}

/*
 * First layer only: turns away requests without a validly signed session
 * cookie with a real redirect (or a 401 for API routes) before any
 * rendering. It can't tell whether the admin was removed since signing in;
 * requireAdmin() in every page, Server Action and Route Handler does that.
 */
async function adminGate(request: NextRequest) {
  const { pathname } = request.nextUrl;

  let response = oldAdminSignInRedirect(request);
  if (!response) {
    if (await verifySessionToken(request.cookies.get(ADMIN_COOKIE)?.value)) {
      response = NextResponse.next();
    } else if (pathname.startsWith("/api/")) {
      response = NextResponse.json({ ok: false, error: "Not signed in." }, { status: 401 });
    } else {
      response = NextResponse.redirect(new URL("/login", request.url));
    }
  }
  return privateHeaders(response);
}

/*
 * Same first layer for the portal (team admins and reps), with its own cookie
 * and secret. requirePortal() / requireTeamAdmin() re-check the member, their
 * role and their team in the database on every request.
 */
async function portalGate(request: NextRequest) {
  let response: NextResponse;
  if (await verifyPortalToken(request.cookies.get(PORTAL_COOKIE)?.value)) {
    response = NextResponse.next();
  } else if (request.nextUrl.pathname.startsWith("/api/")) {
    response = NextResponse.json({ ok: false, error: "Not signed in." }, { status: 401 });
  } else {
    response = NextResponse.redirect(new URL("/login", request.url));
  }
  return privateHeaders(response);
}
