import { describe, expect, it } from "vitest";
import { RESERVED_SLUGS, generateSlug, isValidSlug, slugBase } from "@/lib/teams/slug";

describe("slugBase", () => {
  it.each([
    ["Mike Smith", "mike-smith"],
    ["Mike O'Brien", "mike-obrien"],
    ["Mike O’Brien", "mike-obrien"],
    ["José Núñez", "jose-nunez"],
    ["  Ana   Ruiz  ", "ana-ruiz"],
    ["Jean-Luc Picard", "jean-luc-picard"],
    ["Bob & Sons -- Sales", "bob-sons-sales"],
  ])("%s -> %s", (name, slug) => {
    expect(slugBase(name)).toBe(slug);
  });

  it("pads short names so they meet the 3 character minimum", () => {
    expect(slugBase("Al")).toBe("al-rep");
    expect(slugBase("!!")).toBe("rep");
    expect(isValidSlug(slugBase("Al"))).toBe(true);
  });

  it("never returns a reserved word", () => {
    for (const word of RESERVED_SLUGS) {
      expect(RESERVED_SLUGS.has(slugBase(word))).toBe(false);
      expect(isValidSlug(slugBase(word))).toBe(true);
    }
  });

  it("leaves room for a numbered suffix", () => {
    const long = slugBase("A".repeat(30) + " " + "B".repeat(30));
    expect(long.length).toBeLessThanOrEqual(36);
    expect(isValidSlug(`${long}-99`)).toBe(true);
  });
});

describe("isValidSlug", () => {
  it.each(["mike-smith", "abc", "a1b", "x".repeat(40), "rep-2"])("accepts %s", (slug) => {
    expect(isValidSlug(slug)).toBe(true);
  });

  it.each(["ab", "x".repeat(41), "-mike", "mike-", "Mike", "mike smith", "mike--smith", "mike_smith", "admin", "test", "house", "dioshift"])(
    "refuses %s",
    (slug) => {
      expect(isValidSlug(slug)).toBe(false);
    },
  );
});

describe("generateSlug", () => {
  it("uses the base when it is free", async () => {
    expect(await generateSlug("Mike Smith", async () => false)).toBe("mike-smith");
  });

  it("adds -2, -3 on collisions (current or retired slugs)", async () => {
    const taken = new Set(["mike-smith", "mike-smith-2"]);
    expect(await generateSlug("Mike Smith", async (s) => taken.has(s))).toBe("mike-smith-3");
  });
});
