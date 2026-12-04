import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/*
 * The ds_ref attribution cookie (plan 4.3) and the /r/{slug} link route
 * (plan 4.2). The database lookups are replaced with local stand-ins; the
 * signing and verifying are real.
 */

vi.mock("@/lib/attribution", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/attribution")>();
  return { ...actual, findMemberIdBySlug: vi.fn(), attributionForMember: vi.fn() };
});

const attribution = await import("@/lib/attribution");
const { REF_COOKIE, REF_MAX_AGE_SECONDS, signRefToken, verifyRefToken, ownerColumns, signupAttributionColumns } = attribution;
const { GET } = await import("@/app/r/[slug]/[[...package]]/route");

const SECRET = "zz-unit-referral-secret-0123456789abcdefghij";
const MIKE = "11111111-1111-4111-8111-111111111111";
const ANA = "22222222-2222-4222-8222-222222222222";
const TEAM = "33333333-3333-4333-8333-333333333333";

function fakeAttribution(memberId: string, { inactive = false }: { inactive?: boolean } = {}): import("@/lib/attribution").Attribution {
  return {
    member: {
      id: memberId,
      teamId: TEAM,
      displayName: memberId === MIKE ? "Mike Smith" : "Ana Ruiz",
      email: "rep@example.test",
      phone: null,
      role: "rep",
      slug: memberId === MIKE ? "mike-smith" : "ana-ruiz",
      active: !inactive,
    },
    team: { id: TEAM, name: "Saga", priceBook: "standard" },
    invite: null,
    inactive,
  };
}

beforeEach(() => {
  vi.stubEnv("REFERRAL_COOKIE_SECRET", SECRET);
  vi.mocked(attribution.findMemberIdBySlug).mockReset();
  vi.mocked(attribution.attributionForMember).mockReset();
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("ds_ref token", () => {
  it("signs and verifies the member id and source, nothing else", async () => {
    const token = await signRefToken({ mid: MIKE, src: "link" });
    const claims = await verifyRefToken(token);
    expect(claims).toMatchObject({ mid: MIKE, src: "link" });
    expect(Object.keys(claims!).sort()).toEqual(["iat", "mid", "src"]);
  });

  it("is refused when tampered with", async () => {
    const token = await signRefToken({ mid: MIKE, src: "link" });
    const [h, p, s] = token.split(".");
    const payload = JSON.parse(Buffer.from(p, "base64url").toString());
    payload.mid = ANA;
    const forged = [h, Buffer.from(JSON.stringify(payload)).toString("base64url"), s].join(".");
    expect(await verifyRefToken(forged)).toBeNull();
    expect(await verifyRefToken(`${token.slice(0, -2)}xx`)).toBeNull();
    expect(await verifyRefToken("not-a-token")).toBeNull();
    expect(await verifyRefToken("")).toBeNull();
  });

  it("is refused when signed with another secret", async () => {
    const token = await signRefToken({ mid: MIKE, src: "link" });
    vi.stubEnv("REFERRAL_COOKIE_SECRET", "zz-unit-a-different-secret-0123456789abcdef");
    expect(await verifyRefToken(token)).toBeNull();
  });

  it("lasts 60 days, then is ignored", async () => {
    const issued = new Date("2026-12-04T12:00:00Z");
    const token = await signRefToken({ mid: MIKE, src: "link" }, issued);
    const day = 24 * 60 * 60 * 1000;
    expect(REF_MAX_AGE_SECONDS).toBe(60 * 24 * 60 * 60);
    expect(await verifyRefToken(token, new Date(issued.getTime() + 59 * day))).not.toBeNull();
    expect(await verifyRefToken(token, new Date(issued.getTime() + 61 * day))).toBeNull();
  });

  it("with no secret: can't sign, and every cookie means House", async () => {
    const token = await signRefToken({ mid: MIKE, src: "link" });
    vi.stubEnv("REFERRAL_COOKIE_SECRET", "");
    await expect(signRefToken({ mid: MIKE, src: "link" })).rejects.toThrow();
    expect(await verifyRefToken(token)).toBeNull();
    vi.stubEnv("REFERRAL_COOKIE_SECRET", "too-short");
    expect(await verifyRefToken(token)).toBeNull();
  });

  it("refuses a member id that isn't a uuid", async () => {
    const token = await signRefToken({ mid: "mike", src: "link" });
    expect(await verifyRefToken(token)).toBeNull();
  });
});

describe("owner columns", () => {
  it("active rep: team and rep, source rep_link", () => {
    expect(signupAttributionColumns(fakeAttribution(MIKE))).toEqual({
      team_id: TEAM,
      rep_id: MIKE,
      attribution_source: "rep_link",
      attributed_member_id: MIKE,
    });
  });

  it("inactive rep: the team with no rep, and whose link it was", () => {
    expect(signupAttributionColumns(fakeAttribution(MIKE, { inactive: true }))).toEqual({
      team_id: TEAM,
      rep_id: null,
      attribution_source: "inactive_rep_link",
      attributed_member_id: MIKE,
    });
    expect(ownerColumns(fakeAttribution(MIKE, { inactive: true }))).toEqual({ team_id: TEAM, rep_id: null });
  });

  it("no link: House", () => {
    expect(signupAttributionColumns(null)).toEqual({ team_id: null, rep_id: null, attribution_source: "house", attributed_member_id: null });
  });
});

// ---------------------------------------------------------------------------
// The /r route
// ---------------------------------------------------------------------------

async function visit(path: string) {
  const [, , slug, ...rest] = path.split("/");
  const response = await GET(new NextRequest(`http://localhost:3000${path}`), {
    params: Promise.resolve({ slug, package: rest.length ? rest : undefined }),
  } as never);
  const cookie = response.cookies.get(REF_COOKIE);
  return {
    status: response.status,
    location: response.headers.get("location"),
    cacheControl: response.headers.get("cache-control"),
    robots: response.headers.get("x-robots-tag"),
    cookie,
    claims: cookie ? await verifyRefToken(cookie.value) : null,
  };
}

describe("/r/{slug}", () => {
  it("'Let the client choose' lands on the homepage and sets the cookie", async () => {
    vi.mocked(attribution.findMemberIdBySlug).mockResolvedValue(MIKE);
    vi.mocked(attribution.attributionForMember).mockResolvedValue(fakeAttribution(MIKE));
    const r = await visit("/r/mike-smith");
    expect(r.status).toBe(307);
    expect(r.location).toBe("http://localhost:3000/");
    expect(r.claims).toMatchObject({ mid: MIKE, src: "link" });
    expect(r.cookie).toMatchObject({ httpOnly: true, sameSite: "lax", path: "/", maxAge: REF_MAX_AGE_SECONDS });
    expect(r.cacheControl).toBe("private, no-store");
    expect(r.robots).toBe("noindex");
  });

  it("a package link goes straight to /signup with the plan selected", async () => {
    vi.mocked(attribution.findMemberIdBySlug).mockResolvedValue(MIKE);
    vi.mocked(attribution.attributionForMember).mockResolvedValue(fakeAttribution(MIKE));
    const r = await visit("/r/mike-smith/150k");
    expect(r.location).toBe("http://localhost:3000/signup?package=150k");
    expect(r.claims?.mid).toBe(MIKE);
  });

  it("an unknown package goes to the homepage, still credited", async () => {
    vi.mocked(attribution.findMemberIdBySlug).mockResolvedValue(MIKE);
    vi.mocked(attribution.attributionForMember).mockResolvedValue(fakeAttribution(MIKE));
    const r = await visit("/r/mike-smith/999k");
    expect(r.location).toBe("http://localhost:3000/");
    expect(r.claims?.mid).toBe(MIKE);
  });

  it("an inactive rep's link still sets the cookie (the team gets the client)", async () => {
    vi.mocked(attribution.findMemberIdBySlug).mockResolvedValue(MIKE);
    vi.mocked(attribution.attributionForMember).mockResolvedValue(fakeAttribution(MIKE, { inactive: true }));
    const r = await visit("/r/mike-smith");
    expect(r.claims?.mid).toBe(MIKE);
  });

  it("an unknown slug or an inactive team: redirect, no cookie (House)", async () => {
    vi.mocked(attribution.findMemberIdBySlug).mockResolvedValue(null);
    expect((await visit("/r/nobody/150k")).cookie).toBeUndefined();
    expect((await visit("/r/nobody/150k")).location).toBe("http://localhost:3000/signup?package=150k");

    vi.mocked(attribution.findMemberIdBySlug).mockResolvedValue(MIKE);
    vi.mocked(attribution.attributionForMember).mockResolvedValue(null);
    const r = await visit("/r/mike-smith");
    expect(r.cookie).toBeUndefined();
    expect(r.location).toBe("http://localhost:3000/");
  });

  it("a database error still redirects, as House", async () => {
    vi.mocked(attribution.findMemberIdBySlug).mockRejectedValue(new Error("down"));
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    const r = await visit("/r/mike-smith/150k");
    spy.mockRestore();
    expect(r.location).toBe("http://localhost:3000/signup?package=150k");
    expect(r.cookie).toBeUndefined();
  });

  it("last link wins: rep B's link after rep A's sets a cookie for rep B", async () => {
    vi.mocked(attribution.findMemberIdBySlug).mockResolvedValueOnce(MIKE).mockResolvedValueOnce(ANA);
    vi.mocked(attribution.attributionForMember)
      .mockResolvedValueOnce(fakeAttribution(MIKE))
      .mockResolvedValueOnce(fakeAttribution(ANA));
    const first = await visit("/r/mike-smith");
    const second = await visit("/r/ana-ruiz");
    expect(first.claims?.mid).toBe(MIKE);
    // Same cookie name and path, so the browser replaces the first with the second.
    expect(second.cookie?.name).toBe(first.cookie?.name);
    expect(second.claims?.mid).toBe(ANA);
  });

  it("without REFERRAL_COOKIE_SECRET, links still redirect but set nothing", async () => {
    vi.stubEnv("REFERRAL_COOKIE_SECRET", "");
    vi.mocked(attribution.findMemberIdBySlug).mockResolvedValue(MIKE);
    vi.mocked(attribution.attributionForMember).mockResolvedValue(fakeAttribution(MIKE));
    const r = await visit("/r/mike-smith/150k");
    expect(r.location).toBe("http://localhost:3000/signup?package=150k");
    expect(r.cookie).toBeUndefined();
  });
});
