import { describe, expect, it } from "vitest";
import {
  effectiveRateBps,
  formatBps,
  formatCpm,
  formatEffectiveRate,
  parseDollarsToCents,
  parsePercentToBps,
  priceBookCpmCents,
  rateInEffect,
  wholesaleCpmProblem,
} from "@/lib/teams/rates";
import type { RateChangeRow } from "@/lib/teams/types";

describe("wholesale CPM rules", () => {
  it("the standard price book is $25 retail", () => {
    expect(priceBookCpmCents()).toBe(2500);
  });

  it("refuses $25 (equal to retail) and above, allows below", () => {
    expect(wholesaleCpmProblem(2500)).toMatch(/below the retail CPM \(\$25\.00\)/);
    expect(wholesaleCpmProblem(3000)).not.toBeNull();
    expect(wholesaleCpmProblem(1500)).toBeNull();
    expect(wholesaleCpmProblem(2499)).toBeNull();
  });

  it("refuses zero, negative and fractional cents", () => {
    expect(wholesaleCpmProblem(0)).not.toBeNull();
    expect(wholesaleCpmProblem(-100)).not.toBeNull();
    expect(wholesaleCpmProblem(15.5)).not.toBeNull();
  });
});

describe("form parsing", () => {
  it.each([
    ["15", 1500],
    ["15.5", 1550],
    ["15.37", 1537],
    ["$15.00", 1500],
    [" 1,234.5 ", 123450],
  ])("dollars %s -> %i cents", (input, cents) => {
    expect(parseDollarsToCents(input)).toBe(cents);
  });

  it.each(["", "abc", "15.555", "-5", "1e3"])("dollars %s -> null", (input) => {
    expect(parseDollarsToCents(input)).toBeNull();
  });

  it.each([
    ["50", 5000],
    ["52.5", 5250],
    ["50%", 5000],
    ["0", 0],
    ["100", 10000],
    ["33.33", 3333],
  ])("percent %s -> %i bps", (input, bps) => {
    expect(parsePercentToBps(input)).toBe(bps);
  });

  it.each(["", "101", "100.01", "-1", "50.125", "half"])("percent %s -> null", (input) => {
    expect(parsePercentToBps(input)).toBeNull();
  });
});

describe("display", () => {
  it("formats CPMs and shares", () => {
    expect(formatCpm(1537)).toBe("$15.37");
    expect(formatCpm(1500)).toBe("$15.00");
    expect(formatBps(5000)).toBe("50%");
    expect(formatBps(5250)).toBe("52.5%");
    expect(formatBps(3333)).toBe("33.33%");
  });

  it("effective rate: 50% share at $25 retail and $15 wholesale shows 20%", () => {
    const bps = effectiveRateBps(5000, 2500, 1500);
    expect(bps).toBe(2000);
    expect(formatEffectiveRate(bps)).toBe("20%");
  });

  it("effective rate: 55% override shows 22%, and rounds to one decimal", () => {
    expect(formatEffectiveRate(effectiveRateBps(5500, 2500, 1500))).toBe("22%");
    expect(formatEffectiveRate(effectiveRateBps(5000, 2500, 1667))).toBe("16.7%");
  });

  it("effective rate is 0 when wholesale is at or above retail", () => {
    expect(effectiveRateBps(5000, 2500, 2500)).toBe(0);
    expect(effectiveRateBps(5000, 2000, 2500)).toBe(0);
  });
});

describe("rateInEffect", () => {
  const changes: Pick<RateChangeRow, "kind" | "member_id" | "value" | "effective_at">[] = [
    { kind: "wholesale_cpm", member_id: null, value: 1500, effective_at: "2026-12-01T00:00:00Z" },
    { kind: "wholesale_cpm", member_id: null, value: 1700, effective_at: "2027-01-01T05:00:00Z" },
    { kind: "rep_share", member_id: null, value: 5000, effective_at: "2026-12-10T00:00:00Z" },
    { kind: "rep_share", member_id: "m1", value: 5500, effective_at: "2026-12-12T00:00:00Z" },
    { kind: "rep_share", member_id: "m1", value: null, effective_at: "2026-12-20T00:00:00Z" },
  ];

  it("uses the latest change at or before the moment, never a future one", () => {
    expect(rateInEffect(changes, "wholesale_cpm", null, new Date("2026-12-31T23:59:59Z"))).toEqual({ value: 1500 });
    expect(rateInEffect(changes, "wholesale_cpm", null, new Date("2027-01-01T05:00:00Z"))).toEqual({ value: 1700 });
  });

  it("the default share is not set before its first change", () => {
    expect(rateInEffect(changes, "rep_share", null, new Date("2026-12-05T00:00:00Z"))).toBeUndefined();
    expect(rateInEffect(changes, "rep_share", null, new Date("2026-12-11T00:00:00Z"))).toEqual({ value: 5000 });
  });

  it("an override can be added and later removed (null)", () => {
    expect(rateInEffect(changes, "rep_share", "m1", new Date("2026-12-15T00:00:00Z"))).toEqual({ value: 5500 });
    expect(rateInEffect(changes, "rep_share", "m1", new Date("2026-12-21T00:00:00Z"))).toEqual({ value: null });
  });
});
