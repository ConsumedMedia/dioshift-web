import "server-only";
import { SignJWT, jwtVerify } from "jose";
import type { AttributionSource } from "@/lib/signups";
import { getSupabaseAdmin } from "@/lib/supabase-admin";
import type { MemberRole } from "@/lib/teams/types";

/*
 * Rep attribution (plan 4.2, 4.3, 4.6 and 4.7).
 *
 * A visit to /r/{slug} sets the ds_ref cookie: a signed JWT with only the
 * member id (no names or emails), valid 60 days. The last link clicked wins:
 * every /r/... visit overwrites it, and nothing else changes or clears it. A
 * tampered or expired cookie is ignored, which means House.
 *
 * Names and the member's and team's state are looked up fresh whenever the
 * cookie is used, so a renamed or deactivated rep is handled correctly:
 * - active member, active team: credited to the member;
 * - inactive member, active team: credited to the team with no rep
 *   ("inactive_rep_link"), and the bar says "Your team: Saga";
 * - inactive team or unknown member: House.
 */

export const REF_COOKIE = "ds_ref";
export const REF_MAX_AGE_SECONDS = 60 * 60 * 24 * 60; // 60 days

const ISSUER = "dioshift-ref";
const AUDIENCE = "dioshift-ref";
const MIN_SECRET_LENGTH = 32;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** link: a /r/... rep link. invite: a /i/... invite link (stage 4). */
export type RefSource = "link" | "invite";

export interface RefClaims {
  /** reseller_members.id */
  mid: string;
  src: RefSource;
  /** client_invites.id, invites only (stage 4). */
  iid?: string;
  /** Seconds since the epoch. */
  iat: number;
}

let warned = false;

function refSecret(): Uint8Array | null {
  const secret = process.env.REFERRAL_COOKIE_SECRET?.trim();
  if (!secret || secret.length < MIN_SECRET_LENGTH) {
    if (!warned) {
      warned = true;
      console.error(
        `[attribution] REFERRAL_COOKIE_SECRET is ${secret ? `shorter than ${MIN_SECRET_LENGTH} characters` : "not set"}. ` +
          "Rep links still redirect, but nobody is credited until it is set (see .env.example).",
      );
    }
    return null;
  }
  return new TextEncoder().encode(secret);
}

/** True when the cookie can be signed. Rep links skip the cookie (House) when it can't. */
export function canSignRefTokens(): boolean {
  return refSecret() !== null;
}

/** Signs a 60 day attribution token. Throws if REFERRAL_COOKIE_SECRET is missing or too short. */
export async function signRefToken(
  claims: { mid: string; src: RefSource; iid?: string },
  now: Date = new Date(),
): Promise<string> {
  const key = refSecret();
  if (!key) throw new Error("REFERRAL_COOKIE_SECRET is not set or too short. See .env.example.");
  const iat = Math.floor(now.getTime() / 1000);
  const payload: Record<string, string> = { mid: claims.mid, src: claims.src };
  if (claims.iid) payload.iid = claims.iid;
  return new SignJWT(payload)
    .setProtectedHeader({ alg: "HS256" })
    .setIssuer(ISSUER)
    .setAudience(AUDIENCE)
    .setIssuedAt(iat)
    .setExpirationTime(iat + REF_MAX_AGE_SECONDS)
    .sign(key);
}

/** The claims in a valid, unexpired attribution token, or null. Never throws. */
export async function verifyRefToken(token: string | null | undefined, now: Date = new Date()): Promise<RefClaims | null> {
  if (!token) return null;
  const key = refSecret();
  if (!key) return null;
  try {
    const { payload } = await jwtVerify(token, key, {
      algorithms: ["HS256"],
      issuer: ISSUER,
      audience: AUDIENCE,
      currentDate: now,
    });
    const { mid, src, iid, iat } = payload as Record<string, unknown>;
    if (typeof mid !== "string" || !UUID.test(mid)) return null;
    if (src !== "link" && src !== "invite") return null;
    if (typeof iat !== "number") return null;
    return { mid, src, iat, ...(typeof iid === "string" && UUID.test(iid) ? { iid } : {}) };
  } catch {
    return null;
  }
}

/** Cookie flags (plan 4.3). */
export function refCookieOptions() {
  return {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax" as const,
    path: "/",
    maxAge: REF_MAX_AGE_SECONDS,
  };
}

// ---------------------------------------------------------------------------
// Database lookups
// ---------------------------------------------------------------------------

export interface AttributedMember {
  id: string;
  teamId: string;
  displayName: string;
  email: string;
  phone: string | null;
  role: MemberRole;
  slug: string;
  active: boolean;
}

export interface AttributedTeam {
  id: string;
  name: string;
  priceBook: string;
}

export interface Attribution {
  member: AttributedMember;
  /** Always an active team: an inactive team means House (null attribution). */
  team: AttributedTeam;
  /** Invites arrive in stage 4. */
  invite: null;
  /** The member is no longer active: credit the team, no rep. */
  inactive: boolean;
}

/** Same shape as a slug, loosely: keeps junk out of queries. Retired slugs follow the same rule. */
const SLUG_SHAPE = /^[a-z0-9][a-z0-9-]{1,38}[a-z0-9]$/;

/**
 * The member a rep link slug belongs to: current slugs first, then retired
 * ones (reseller_slug_history), so a corrected slug's old links keep working.
 * Null for an unknown slug. Throws on database errors.
 */
export async function findMemberIdBySlug(rawSlug: string): Promise<string | null> {
  const slug = rawSlug.trim().toLowerCase();
  if (!SLUG_SHAPE.test(slug)) return null;
  const db = getSupabaseAdmin();
  const current = await db.from("reseller_members").select("id").eq("slug", slug).maybeSingle<{ id: string }>();
  if (current.error) throw new Error(`Could not look up slug ${slug}: ${current.error.message}`);
  if (current.data) return current.data.id;
  const retired = await db.from("reseller_slug_history").select("member_id").eq("slug", slug).maybeSingle<{ member_id: string }>();
  if (retired.error) throw new Error(`Could not look up retired slug ${slug}: ${retired.error.message}`);
  return retired.data?.member_id ?? null;
}

interface MemberLookupRow {
  id: string;
  team_id: string;
  display_name: string;
  email: string;
  phone: string | null;
  role: MemberRole;
  slug: string;
  active: boolean;
}

/**
 * The attribution for a member id, checked against the database now. Null
 * when the member doesn't exist or their team is inactive (House). Throws on
 * database errors.
 */
export async function attributionForMember(memberId: string): Promise<Attribution | null> {
  if (!UUID.test(memberId)) return null;
  const db = getSupabaseAdmin();
  const { data: member, error } = await db
    .from("reseller_members")
    .select("id, team_id, display_name, email, phone, role, slug, active")
    .eq("id", memberId)
    .maybeSingle<MemberLookupRow>();
  if (error) throw new Error(`Could not load member ${memberId}: ${error.message}`);
  if (!member) return null;

  const { data: team, error: teamError } = await db
    .from("reseller_teams")
    .select("id, name, price_book")
    .eq("id", member.team_id)
    .eq("active", true)
    .maybeSingle<{ id: string; name: string; price_book: string }>();
  if (teamError) throw new Error(`Could not load team ${member.team_id}: ${teamError.message}`);
  if (!team) return null;

  return {
    member: {
      id: member.id,
      teamId: member.team_id,
      displayName: member.display_name,
      email: member.email,
      phone: member.phone,
      role: member.role,
      slug: member.slug,
      active: member.active,
    },
    team: { id: team.id, name: team.name, priceBook: team.price_book },
    invite: null,
    inactive: !member.active,
  };
}

/**
 * Reads a ds_ref cookie value: verifies the signature, then checks the
 * member and team in the database. Null means House. Throws on database
 * errors (callers decide whether to fail or treat it as House).
 */
export async function readAttribution(cookieValue: string | null | undefined): Promise<Attribution | null> {
  const claims = await verifyRefToken(cookieValue);
  if (!claims) return null;
  return attributionForMember(claims.mid);
}

/** The streaming_signups and contact_messages owner columns for an attribution. */
export function ownerColumns(a: Attribution | null): { team_id: string | null; rep_id: string | null } {
  if (!a) return { team_id: null, rep_id: null };
  return { team_id: a.team.id, rep_id: a.inactive ? null : a.member.id };
}

/** Every column a new signup gets from its attribution (plan 4.6). */
export function signupAttributionColumns(a: Attribution | null): {
  team_id: string | null;
  rep_id: string | null;
  attribution_source: AttributionSource;
  attributed_member_id: string | null;
} {
  if (!a) return { team_id: null, rep_id: null, attribution_source: "house", attributed_member_id: null };
  return {
    ...ownerColumns(a),
    attribution_source: a.inactive ? "inactive_rep_link" : "rep_link",
    attributed_member_id: a.member.id,
  };
}

/**
 * Attribution for a request: never throws. A database error is logged and
 * treated as House, so a signup or message is never lost over attribution.
 */
export async function readAttributionSafely(cookieValue: string | null | undefined, where: string): Promise<Attribution | null> {
  try {
    return await readAttribution(cookieValue);
  } catch (err) {
    console.error(`[attribution] Could not resolve ds_ref for ${where}. Treating it as House:`, err);
    return null;
  }
}
