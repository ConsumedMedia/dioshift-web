import { describe, expect, it } from "vitest";
import { can, type Actor, type PermissionTarget, type TeamAction } from "@/lib/teams/permissions";

/*
 * The stage 1 rows of the permissions matrix (plan 2.1), for all three roles.
 * Team A: TA a-ta1, TA a-ta2, rep a-rep1, rep a-rep2. Team B: TA b-ta1, rep b-rep1.
 */

const A = "team-a";
const B = "team-b";

const admin: Actor = { kind: "admin", email: "jane@dioshift.com" };
const taA1: Actor = { kind: "member", memberId: "a-ta1", teamId: A, role: "team_admin", email: "ta1@a.test", displayName: "TA A1" };
const repA1: Actor = { kind: "member", memberId: "a-rep1", teamId: A, role: "rep", email: "rep1@a.test", displayName: "Rep A1" };

const target = {
  teamA: { teamId: A },
  teamB: { teamId: B },
  taA1: { teamId: A, memberId: "a-ta1", role: "team_admin" },
  taA2: { teamId: A, memberId: "a-ta2", role: "team_admin" },
  repA1: { teamId: A, memberId: "a-rep1", role: "rep" },
  repA2: { teamId: A, memberId: "a-rep2", role: "rep" },
  taB1: { teamId: B, memberId: "b-ta1", role: "team_admin" },
  repB1: { teamId: B, memberId: "b-rep1", role: "rep" },
  inviteRepA: { teamId: A, role: "rep" },
  inviteTaA: { teamId: A, role: "team_admin" },
  inviteRepB: { teamId: B, role: "rep" },
} satisfies Record<string, PermissionTarget>;

type Row = [label: string, action: TeamAction, target: PermissionTarget, admin: boolean, teamAdmin: boolean, rep: boolean];

const rows: Row[] = [
  // Teams
  ["list all teams", "team.list", {}, true, false, false],
  ["create a team", "team.create", {}, true, false, false],
  ["view own team", "team.view", target.teamA, true, true, true],
  ["view another team", "team.view", target.teamB, true, false, false],
  ["rename own team", "team.rename", target.teamA, true, true, false],
  ["rename another team", "team.rename", target.teamB, true, false, false],
  ["deactivate own team", "team.deactivate", target.teamA, true, false, false],
  ["reactivate a team", "team.reactivate", target.teamA, true, false, false],
  ["set payment contact", "team.setPaymentContact", target.teamA, true, false, false],
  ["see team history", "team.viewActivity", target.teamA, true, true, false],
  ["see another team's history", "team.viewActivity", target.teamB, true, false, false],
  // Members
  ["see own team's members", "member.list", target.teamA, true, true, false],
  ["see another team's members", "member.list", target.teamB, true, false, false],
  ["view a rep in own team", "member.view", target.repA2, true, true, false],
  ["view self", "member.view", target.repA1, true, true, true],
  ["view a member of another team", "member.view", target.repB1, true, false, false],
  ["invite a rep to own team", "member.invite", target.inviteRepA, true, true, false],
  ["invite a team admin to own team", "member.invite", target.inviteTaA, true, true, false],
  ["invite a rep to another team", "member.invite", target.inviteRepB, true, false, false],
  ["edit a rep's name and phone", "member.editProfile", target.repA2, true, true, false],
  ["edit own name and phone (rep)", "member.editProfile", target.repA1, true, true, true],
  ["edit own name and phone (TA)", "member.editProfile", target.taA1, true, true, false],
  ["edit another TA's name and phone", "member.editProfile", target.taA2, true, false, false],
  ["edit a rep in another team", "member.editProfile", target.repB1, true, false, false],
  ["change a member's email", "member.changeEmail", target.repA2, true, false, false],
  ["change a member's slug", "member.changeSlug", target.repA2, true, false, false],
  ["promote a rep", "member.promote", target.repA2, true, false, false],
  ["demote a TA", "member.demote", target.taA2, true, false, false],
  ["deactivate a rep in own team", "member.deactivate", target.repA2, true, true, false],
  ["reactivate a rep in own team", "member.reactivate", target.repA2, true, true, false],
  ["deactivate another TA", "member.deactivate", target.taA2, true, false, false],
  ["reactivate another TA", "member.reactivate", target.taA2, true, false, false],
  ["deactivate a rep in another team", "member.deactivate", target.repB1, true, false, false],
  ["deactivate a TA in another team", "member.deactivate", target.taB1, true, false, false],
  // Rates
  ["see own team's wholesale CPM", "rate.viewWholesale", target.teamA, true, true, false],
  ["see another team's wholesale CPM", "rate.viewWholesale", target.teamB, true, false, false],
  ["set the wholesale CPM", "rate.setWholesale", target.teamA, true, false, false],
  ["set own team's default share", "rate.setDefaultShare", target.teamA, true, true, false],
  ["set another team's default share", "rate.setDefaultShare", target.teamB, true, false, false],
  ["set a member's share override", "rate.setOverride", target.repA2, true, true, false],
  ["see every member's share", "rate.viewShares", target.teamA, true, true, false],
];

describe("can(): the permissions matrix", () => {
  describe.each(rows)("%s", (_label, action, t, adminOk, taOk, repOk) => {
    it(`Dioshift admin: ${adminOk ? "allowed" : "refused"}`, () => expect(can(admin, action, t)).toBe(adminOk));
    it(`team admin of team A: ${taOk ? "allowed" : "refused"}`, () => expect(can(taA1, action, t)).toBe(taOk));
    it(`rep of team A: ${repOk ? "allowed" : "refused"}`, () => expect(can(repA1, action, t)).toBe(repOk));
  });

  it("a rep can't act on another rep's record in the same team", () => {
    for (const action of ["member.view", "member.editProfile", "member.deactivate", "member.reactivate"] as const) {
      expect(can(repA1, action, target.repA2)).toBe(false);
    }
  });

  it("a team admin can't deactivate themselves", () => {
    expect(can(taA1, "member.deactivate", target.taA1)).toBe(false);
  });

  it("a team admin of team A acting on team B is refused for every action", () => {
    const actions = [...new Set(rows.map((r) => r[1]))];
    for (const action of actions) {
      expect(can(taA1, action, target.teamB)).toBe(false);
      expect(can(taA1, action, target.repB1)).toBe(false);
      expect(can(taA1, action, target.taB1)).toBe(false);
    }
  });

  it("a member action with no team in the target is refused", () => {
    expect(can(taA1, "member.invite", { role: "rep" })).toBe(false);
    expect(can(taA1, "team.rename", {})).toBe(false);
  });

  it("inviting needs a valid role", () => {
    expect(can(taA1, "member.invite", { teamId: A })).toBe(false);
  });
});
