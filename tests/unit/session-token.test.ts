import { SignJWT } from "jose";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  SESSION_MAX_AGE_SECONDS,
  signPortalToken,
  signSessionToken,
  verifyPortalToken,
  verifySessionToken,
} from "@/lib/auth/session-token";

const ADMIN_SECRET = "unit-test-admin-secret-0123456789abcdefghij";
const PORTAL_SECRET = "unit-test-portal-secret-0123456789abcdefghij";
const MID = "4f0c8c6e-2a51-4c0b-9b8e-6f0e6a0b1c2d";

function tamper(token: string): string {
  const [header, payload, signature] = token.split(".");
  const claims = JSON.parse(Buffer.from(payload, "base64url").toString());
  claims.email = "someone-else@example.test";
  return [header, Buffer.from(JSON.stringify(claims)).toString("base64url"), signature].join(".");
}

describe("session tokens", () => {
  beforeEach(() => {
    vi.stubEnv("ADMIN_SESSION_SECRET", ADMIN_SECRET);
    vi.stubEnv("PORTAL_SESSION_SECRET", PORTAL_SECRET);
    vi.spyOn(console, "error").mockImplementation(() => {});
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("admin tokens round trip, exactly as before (email claim, dioshift-admin)", async () => {
    const token = await signSessionToken("jane@dioshift.com");
    expect(await verifySessionToken(token)).toBe("jane@dioshift.com");
    const claims = JSON.parse(Buffer.from(token.split(".")[1], "base64url").toString());
    expect(claims).toMatchObject({ email: "jane@dioshift.com", iss: "dioshift-admin", aud: "dioshift-admin" });
    expect(claims.exp - claims.iat).toBe(SESSION_MAX_AGE_SECONDS);
  });

  it("portal tokens round trip with email and member id", async () => {
    const token = await signPortalToken({ email: "mike@saga.test", mid: MID });
    expect(await verifyPortalToken(token)).toEqual({ email: "mike@saga.test", mid: MID });
  });

  it("a portal token fails admin verification", async () => {
    const token = await signPortalToken({ email: "mike@saga.test", mid: MID });
    expect(await verifySessionToken(token)).toBeNull();
  });

  it("an admin token fails portal verification", async () => {
    const token = await signSessionToken("jane@dioshift.com");
    expect(await verifyPortalToken(token)).toBeNull();
  });

  it("realms stay apart even if both secrets are set to the same value (audience differs)", async () => {
    vi.stubEnv("PORTAL_SESSION_SECRET", ADMIN_SECRET);
    const portal = await signPortalToken({ email: "mike@saga.test", mid: MID });
    const admin = await signSessionToken("jane@dioshift.com");
    expect(await verifySessionToken(portal)).toBeNull();
    expect(await verifyPortalToken(admin)).toBeNull();
  });

  it("a token with the wrong audience is refused", async () => {
    const wrong = await new SignJWT({ email: "mike@saga.test", mid: MID })
      .setProtectedHeader({ alg: "HS256" })
      .setIssuer("dioshift-portal")
      .setAudience("someone-else")
      .setIssuedAt()
      .setExpirationTime("1h")
      .sign(new TextEncoder().encode(PORTAL_SECRET));
    expect(await verifyPortalToken(wrong)).toBeNull();
  });

  it("an expired token is refused", async () => {
    vi.useFakeTimers({ now: new Date("2026-01-01T00:00:00Z") });
    const portal = await signPortalToken({ email: "mike@saga.test", mid: MID });
    const admin = await signSessionToken("jane@dioshift.com");
    vi.setSystemTime(new Date(Date.parse("2026-01-01T00:00:00Z") + (SESSION_MAX_AGE_SECONDS + 60) * 1000));
    expect(await verifyPortalToken(portal)).toBeNull();
    expect(await verifySessionToken(admin)).toBeNull();
  });

  it("a tampered token is refused", async () => {
    expect(await verifyPortalToken(tamper(await signPortalToken({ email: "mike@saga.test", mid: MID })))).toBeNull();
    expect(await verifySessionToken(tamper(await signSessionToken("jane@dioshift.com")))).toBeNull();
  });

  it("a token signed with another secret is refused", async () => {
    const token = await signPortalToken({ email: "mike@saga.test", mid: MID });
    vi.stubEnv("PORTAL_SESSION_SECRET", "a-completely-different-secret-0123456789abc");
    expect(await verifyPortalToken(token)).toBeNull();
  });

  it("missing or short secrets: signing throws and verifying returns null", async () => {
    const token = await signPortalToken({ email: "mike@saga.test", mid: MID });
    vi.stubEnv("PORTAL_SESSION_SECRET", "");
    await expect(signPortalToken({ email: "mike@saga.test", mid: MID })).rejects.toThrow(/PORTAL_SESSION_SECRET/);
    expect(await verifyPortalToken(token)).toBeNull();
    vi.stubEnv("ADMIN_SESSION_SECRET", "too-short");
    await expect(signSessionToken("jane@dioshift.com")).rejects.toThrow(/ADMIN_SESSION_SECRET/);
  });

  it("empty and garbage values are refused without throwing", async () => {
    for (const value of [undefined, null, "", "not-a-jwt", "a.b.c"]) {
      expect(await verifyPortalToken(value)).toBeNull();
      expect(await verifySessionToken(value)).toBeNull();
    }
  });

  it("a portal token without a member id is refused", async () => {
    const noMid = await new SignJWT({ email: "mike@saga.test" })
      .setProtectedHeader({ alg: "HS256" })
      .setIssuer("dioshift-portal")
      .setAudience("dioshift-portal")
      .setIssuedAt()
      .setExpirationTime("1h")
      .sign(new TextEncoder().encode(PORTAL_SECRET));
    expect(await verifyPortalToken(noMid)).toBeNull();
  });
});
