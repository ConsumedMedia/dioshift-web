/*
 * Rep link URLs (plan 4.1). Built only on the server from the member's slug,
 * so reps never type a URL:
 *   {site}/r/{slug}            "Let the client choose": the homepage, with the partner bar
 *   {site}/r/{slug}/{package}  /signup with that plan selected
 */

/** "/r/mike-smith" or "/r/mike-smith/150k". */
export function repLinkPath(slug: string, packageId?: string | null): string {
  const base = `/r/${encodeURIComponent(slug)}`;
  return packageId ? `${base}/${encodeURIComponent(packageId)}` : base;
}

/** The full link, from SITE_URL (no trailing slash). */
export function repLinkUrl(siteUrl: string, slug: string, packageId?: string | null): string {
  return `${siteUrl.replace(/\/+$/, "")}${repLinkPath(slug, packageId)}`;
}

/** The picker value for "Let the client choose (homepage)". */
export const CHOOSE_PACKAGE = "choose";
