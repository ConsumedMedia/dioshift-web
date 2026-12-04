import "server-only";
import { cacheLife } from "next/cache";
import { attributionForMember, verifyRefToken } from "@/lib/attribution";
import type { PartnerNames } from "@/lib/teams/names";

/*
 * Names for the partner bar and the signup "Your rep" line (plan 4.5).
 * The cookie is read and verified outside the cache (runtime APIs can't be
 * used inside "use cache"), then the names are looked up through a cached
 * function keyed by member id, so a burst of page views doesn't query the
 * database each time. A rename or deactivation shows within a few minutes.
 *
 * Display only. Signups and messages always resolve attribution fresh
 * (lib/attribution.ts readAttribution), never from this cache.
 */

async function partnerNamesFor(memberId: string): Promise<PartnerNames | null> {
  "use cache";
  cacheLife("minutes");
  const a = await attributionForMember(memberId);
  if (!a) return null;
  return { repName: a.member.displayName, teamName: a.team.name, inactive: a.inactive };
}

/** Names for a ds_ref cookie value, or null (House). Never throws: the bar is never worth an error page. */
export async function partnerNamesFromCookie(cookieValue: string | undefined): Promise<PartnerNames | null> {
  if (!cookieValue) return null;
  const claims = await verifyRefToken(cookieValue);
  if (!claims) return null;
  try {
    return await partnerNamesFor(claims.mid);
  } catch (err) {
    console.error("[partner-bar] Could not load names for the partner bar:", err);
    return null;
  }
}
