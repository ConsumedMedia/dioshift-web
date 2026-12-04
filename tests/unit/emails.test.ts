import { describe, expect, it } from "vitest";
import {
  buildMemberAddedEmail,
  buildPortalSignInEmail,
  buildTeamDeactivatedDioshiftEmail,
  buildTeamDeactivatedTeamEmail,
  type BuiltEmail,
} from "@/lib/emails/teams";

/* Emails 1, 2, 14 and 15, built with local stand-ins. Nothing is sent. */

const BANNED = /—|\bunlock|\belevate|\bseamless|\bleverage|game-changer|\bempower/i;

function allText(email: BuiltEmail): string {
  return `${email.subject}\n${email.html}\n${email.text}`;
}

describe("1. portal sign-in link", () => {
  it("names the team and carries the link", () => {
    const email = buildPortalSignInEmail({ teamName: "Saga", link: "https://dioshift.com/login/confirm?token=abc" });
    expect(email.html).toContain("Sign in to Saga on Dioshift");
    expect(email.text).toContain("https://dioshift.com/login/confirm?token=abc");
    expect(email.text).toContain("15 minutes");
  });

  it("with the default team name, says Dioshift only", () => {
    const email = buildPortalSignInEmail({ teamName: "Team", link: "https://dioshift.com/x" });
    expect(email.html).toContain("Sign in to Dioshift");
    expect(email.html).not.toContain("Sign in to Team");
  });
});

describe("2. you've been added", () => {
  it("by a team admin", () => {
    const email = buildMemberAddedEmail({
      to: "mike@saga.test",
      teamName: "Saga",
      role: "rep",
      addedByName: "Jane Doe",
      loginUrl: "https://dioshift.com/login",
    });
    expect(email.subject).toBe("You've been added to Saga on Dioshift");
    expect(email.text).toContain("Jane Doe added you to Saga on Dioshift as a Saga Rep.");
    expect(email.text).toContain("https://dioshift.com/login");
  });

  it("by Dioshift, with the default team name", () => {
    const email = buildMemberAddedEmail({
      to: "ta@saga.test",
      teamName: "Team",
      role: "team_admin",
      addedByName: null,
      loginUrl: "https://dioshift.com/login",
    });
    expect(email.text).toContain("You've been added to a team on Dioshift as a team admin.");
  });

  it("escapes names in the HTML", () => {
    const email = buildMemberAddedEmail({
      to: "x@saga.test",
      teamName: "<b>Saga</b>",
      role: "rep",
      addedByName: "<script>alert(1)</script>",
      loginUrl: "https://dioshift.com/login",
    });
    expect(email.html).not.toContain("<script>");
    expect(email.html).not.toContain("<b>Saga</b>");
    expect(email.html).toContain("&lt;script&gt;");
  });
});

describe("14 and 15. team deactivated", () => {
  it("tells the team admins their account is off", () => {
    const email = buildTeamDeactivatedTeamEmail({ teamName: "Saga", contactUrl: "https://dioshift.com/contact" });
    expect(email.subject).toBe("Your Saga account on Dioshift is turned off");
    expect(email.text).toContain("https://dioshift.com/contact");
  });

  it("tells Dioshift who did it and where the clients went", () => {
    const email = buildTeamDeactivatedDioshiftEmail({
      teamName: "Saga",
      actorEmail: "jane@dioshift.com",
      clientsMoved: 14,
      movedToName: null,
      teamUrl: "https://dioshift.com/admin/teams/1",
    });
    expect(email.text).toContain("Saga was deactivated by jane@dioshift.com. 14 clients moved to House.");
    const one = buildTeamDeactivatedDioshiftEmail({
      teamName: "Saga",
      actorEmail: "jane@dioshift.com",
      clientsMoved: 1,
      movedToName: "North",
      teamUrl: "https://dioshift.com/admin/teams/1",
    });
    expect(one.text).toContain("1 client moved to North.");
  });
});

describe("copy rules", () => {
  const emails: BuiltEmail[] = [
    buildPortalSignInEmail({ teamName: "Saga", link: "https://dioshift.com/x" }),
    buildMemberAddedEmail({ to: "a@b.test", teamName: "Saga", role: "rep", addedByName: "Jane", loginUrl: "https://dioshift.com/login" }),
    buildMemberAddedEmail({ to: "a@b.test", teamName: "Team", role: "team_admin", addedByName: null, loginUrl: "https://dioshift.com/login" }),
    buildTeamDeactivatedTeamEmail({ teamName: "Saga", contactUrl: "https://dioshift.com/contact" }),
    buildTeamDeactivatedDioshiftEmail({ teamName: "Saga", actorEmail: "j@d.com", clientsMoved: 0, movedToName: null, teamUrl: "https://x" }),
  ];

  it("no em dashes or banned words", () => {
    for (const email of emails) expect(allText(email)).not.toMatch(BANNED);
  });

  it("no money, rates or shares in any of them", () => {
    for (const email of emails) expect(allText(email)).not.toMatch(/\$\d|%|CPM|wholesale|commission|share/i);
  });
});
