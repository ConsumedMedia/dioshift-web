import { SignJWT, jwtVerify } from "jose";

/*
 * Session cookies: signed JWTs (HS256). Two realms that never accept each
 * other's tokens, because each has its own secret AND its own issuer and
 * audience:
 *
 *   admin  (unchanged)  cookie ds_admin   ADMIN_SESSION_SECRET   dioshift-admin   claims: email
 *   portal              cookie ds_portal  PORTAL_SESSION_SECRET  dioshift-portal  claims: email, mid
 *
 * Kept free of "server-only" and database imports so proxy.ts can check the
 * signature too. A valid signature alone is NOT enough to let anyone in:
 * lib/admin/auth.ts and lib/auth/portal.ts re-check the account in the
 * database on every request.
 */

export const ADMIN_COOKIE = "ds_admin";
export const PORTAL_COOKIE = "ds_portal";
export const SESSION_MAX_AGE_SECONDS = 60 * 60 * 24 * 30; // 30 days

const MIN_SECRET_LENGTH = 32;

type Realm = "admin" | "portal";

const REALMS: Record<Realm, { secretEnv: string; issuer: string; audience: string; label: string }> = {
  admin: { secretEnv: "ADMIN_SESSION_SECRET", issuer: "dioshift-admin", audience: "dioshift-admin", label: "Admin" },
  portal: { secretEnv: "PORTAL_SESSION_SECRET", issuer: "dioshift-portal", audience: "dioshift-portal", label: "Portal" },
};

const warned = new Set<Realm>();

function secretKey(realm: Realm): Uint8Array | null {
  const { secretEnv, label } = REALMS[realm];
  const secret = process.env[secretEnv]?.trim();
  if (!secret || secret.length < MIN_SECRET_LENGTH) {
    if (!warned.has(realm)) {
      warned.add(realm);
      console.error(
        `[auth] ${secretEnv} is ${secret ? `shorter than ${MIN_SECRET_LENGTH} characters` : "not set"}. ` +
          `${label} sign-in is disabled until it is set (see .env.example).`,
      );
    }
    return null;
  }
  return new TextEncoder().encode(secret);
}

async function sign(realm: Realm, claims: Record<string, string>): Promise<string> {
  const key = secretKey(realm);
  if (!key) throw new Error(`${REALMS[realm].secretEnv} is not set or too short. See .env.example.`);
  const { issuer, audience } = REALMS[realm];
  return new SignJWT(claims)
    .setProtectedHeader({ alg: "HS256" })
    .setIssuer(issuer)
    .setAudience(audience)
    .setIssuedAt()
    .setExpirationTime(`${SESSION_MAX_AGE_SECONDS}s`)
    .sign(key);
}

async function verify(realm: Realm, token: string | undefined | null): Promise<Record<string, unknown> | null> {
  if (!token) return null;
  const key = secretKey(realm);
  if (!key) return null;
  const { issuer, audience } = REALMS[realm];
  try {
    const { payload } = await jwtVerify(token, key, { algorithms: ["HS256"], issuer, audience });
    return payload;
  } catch {
    return null;
  }
}

const nonEmpty = (value: unknown): value is string => typeof value === "string" && value !== "";

// ---------------------------------------------------------------------------
// Admin realm (exactly as before)
// ---------------------------------------------------------------------------

/** Signs a 30 day admin session for `email`. Throws if ADMIN_SESSION_SECRET is missing or too short. */
export async function signSessionToken(email: string): Promise<string> {
  return sign("admin", { email });
}

/** The email in a valid, unexpired admin session token, or null. Never throws. */
export async function verifySessionToken(token: string | undefined | null): Promise<string | null> {
  const payload = await verify("admin", token);
  return payload && nonEmpty(payload.email) ? payload.email : null;
}

// ---------------------------------------------------------------------------
// Portal realm (team admins and reps)
// ---------------------------------------------------------------------------

export interface PortalTokenClaims {
  email: string;
  /** reseller_members.id */
  mid: string;
}

/** Signs a 30 day portal session. Throws if PORTAL_SESSION_SECRET is missing or too short. */
export async function signPortalToken(claims: PortalTokenClaims): Promise<string> {
  return sign("portal", { email: claims.email, mid: claims.mid });
}

/** The claims in a valid, unexpired portal session token, or null. Never throws. */
export async function verifyPortalToken(token: string | undefined | null): Promise<PortalTokenClaims | null> {
  const payload = await verify("portal", token);
  if (!payload || !nonEmpty(payload.email) || !nonEmpty(payload.mid)) return null;
  return { email: payload.email, mid: payload.mid };
}
