import { describe, expect, it } from "vitest";
import type { PortalSession } from "@/lib/auth/portal-session";
import { scopeMembers, scopeTeam } from "@/lib/portal/scope";

/** Records the filters a query gets. */
class FakeQuery {
  filters: [string, string][] = [];
  eq(column: string, value: string): FakeQuery {
    this.filters.push([column, value]);
    return this;
  }
}

const base: Omit<PortalSession, "role" | "memberId"> = {
  teamId: "team-a",
  email: "x@a.test",
  displayName: "X",
  teamName: "Saga",
  teamHasDefaultShare: true,
};

describe("portal scope helpers", () => {
  it("a team admin sees the whole team", () => {
    const q = scopeMembers(new FakeQuery(), { ...base, role: "team_admin", memberId: "ta-1" });
    expect(q.filters).toEqual([["team_id", "team-a"]]);
  });

  it("a rep sees only themselves", () => {
    const q = scopeMembers(new FakeQuery(), { ...base, role: "rep", memberId: "rep-1" });
    expect(q.filters).toEqual([
      ["team_id", "team-a"],
      ["id", "rep-1"],
    ]);
  });

  it("the team scope is the session's team", () => {
    const q = scopeTeam(new FakeQuery(), { ...base, role: "rep", memberId: "rep-1" });
    expect(q.filters).toEqual([["id", "team-a"]]);
  });
});
