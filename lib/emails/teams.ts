import "server-only";
import { escapeHtml, getResend } from "@/lib/email";
import { P, emailButton, emailLayout } from "@/lib/emails/layout";
import { notifyEmails } from "@/lib/emails/signup";
import { missingEnv } from "@/lib/env";
import { DEFAULT_TEAM_NAME, type MemberRole } from "@/lib/teams/types";

/*
 * Team and portal emails (plan section 8): 1 sign-in link, 2 you've been
 * added, 14 and 15 team deactivated. Each email is built by a pure function
 * (unit tested) and sent by a small wrapper. Callers never let a failed email
 * undo or block the action that sent it; they log it.
 *
 * Nothing here ever includes rates, shares or money.
 */

export interface BuiltEmail {
  subject: string;
  html: string;
  text: string;
}

const EMAIL_ENV = ["RESEND_API_KEY", "CONTACT_FROM_EMAIL"] as const;

async function send(to: string | string[], email: BuiltEmail): Promise<void> {
  const missing = missingEnv(EMAIL_ENV);
  if (missing.length > 0) {
    throw new Error(`Team emails are not configured. Missing environment variable(s): ${missing.join(", ")}.`);
  }
  const { error } = await getResend().emails.send({
    from: process.env.CONTACT_FROM_EMAIL!.trim(),
    to,
    subject: email.subject,
    html: email.html,
    text: email.text,
  });
  if (error) throw new Error(`Resend rejected "${email.subject}": ${error.message}`);
}

const hasOwnName = (teamName: string) => teamName.trim() !== "" && teamName !== DEFAULT_TEAM_NAME;

/** "Saga", or "your team" while the team still has the default name. */
function teamPhrase(teamName: string): string {
  return hasOwnName(teamName) ? teamName : "your team";
}

/** "a Saga Rep", or "a rep" with the default name. */
function rolePhrase(teamName: string, role: MemberRole): string {
  if (!hasOwnName(teamName)) return role === "team_admin" ? "a team admin" : "a rep";
  return `a ${teamName} ${role === "team_admin" ? "Admin" : "Rep"}`;
}

function block(paragraphs: string[]): string {
  return `<div style="padding:8px 12px 4px;">${paragraphs.join("")}</div>`;
}

// ---------------------------------------------------------------------------
// 1. Sign-in link (portal)
// ---------------------------------------------------------------------------

export function buildPortalSignInEmail({ teamName, link }: { teamName: string; link: string }): BuiltEmail {
  const title = hasOwnName(teamName) ? `Sign in to ${teamName} on Dioshift` : "Sign in to Dioshift";
  const lead = "Use the button below to sign in. The link expires in 15 minutes and works once.";
  const ignore = "If you didn't ask to sign in, you can ignore this email. Nobody can sign in without this link.";
  return {
    subject: "Your Dioshift sign-in link",
    html: emailLayout({
      heading: title,
      body: block([
        `<p style="${P}">${escapeHtml(lead)}</p>`,
        `<p style="${P}">${emailButton("Sign in", link)}</p>`,
        `<p style="${P}font-size:13px;color:#6b7280;">Or paste this link into your browser:<br><span style="word-break:break-all;">${escapeHtml(link)}</span></p>`,
      ]),
      footer: escapeHtml(ignore),
    }),
    text: [title, "", lead, "", link, "", ignore].join("\n"),
  };
}

export async function sendPortalSignInLink(to: string, teamName: string, link: string): Promise<void> {
  await send(to, buildPortalSignInEmail({ teamName, link }));
}

// ---------------------------------------------------------------------------
// 2. You've been added
// ---------------------------------------------------------------------------

export interface MemberAddedInput {
  to: string;
  teamName: string;
  role: MemberRole;
  /** The team admin's name, or null when a Dioshift admin added them. */
  addedByName: string | null;
  loginUrl: string;
}

export function buildMemberAddedEmail(input: MemberAddedInput): BuiltEmail {
  const team = teamPhrase(input.teamName);
  const onDioshift = hasOwnName(input.teamName) ? `${team} on Dioshift` : "a team on Dioshift";
  const lead = input.addedByName
    ? `${input.addedByName} added you to ${hasOwnName(input.teamName) ? `${team} on Dioshift` : "their team on Dioshift"} as ${rolePhrase(input.teamName, input.role)}.`
    : `You've been added to ${onDioshift} as ${rolePhrase(input.teamName, input.role)}.`;
  const how = `To sign in, go to ${input.loginUrl} and enter this email address (${input.to}). We'll email you a sign-in link. There's no password.`;
  const subject = hasOwnName(input.teamName) ? `You've been added to ${input.teamName} on Dioshift` : "You've been added to a team on Dioshift";
  const footer = input.addedByName
    ? `If you weren't expecting this, check with ${input.addedByName}.`
    : "If you weren't expecting this, reply to let us know.";

  return {
    subject,
    html: emailLayout({
      heading: subject,
      body: block([
        `<p style="${P}">${escapeHtml(lead)}</p>`,
        `<p style="${P}">To sign in, enter this email address (${escapeHtml(input.to)}) on the sign-in page. We'll email you a sign-in link. There's no password.</p>`,
        `<p style="${P}">${emailButton("Go to sign-in", input.loginUrl)}</p>`,
      ]),
      footer: escapeHtml(footer),
    }),
    text: [subject, "", lead, "", how].join("\n"),
  };
}

export async function sendMemberAdded(input: MemberAddedInput): Promise<void> {
  await send(input.to, buildMemberAddedEmail(input));
}

// ---------------------------------------------------------------------------
// 14. Team deactivated (to the team's admins)
// ---------------------------------------------------------------------------

export function buildTeamDeactivatedTeamEmail({ teamName, contactUrl }: { teamName: string; contactUrl: string }): BuiltEmail {
  const subject = hasOwnName(teamName) ? `Your ${teamName} account on Dioshift is turned off` : "Your team's account on Dioshift is turned off";
  const lead = `${subject}. You and your team can no longer sign in.`;
  const contact = `Contact Dioshift with questions: ${contactUrl}`;
  return {
    subject,
    html: emailLayout({
      heading: subject,
      body: block([
        `<p style="${P}">${escapeHtml(lead)}</p>`,
        `<p style="${P}">${emailButton("Contact Dioshift", contactUrl)}</p>`,
      ]),
      footer: "You're getting this because you're a team admin on Dioshift.",
    }),
    text: [subject, "", lead, "", contact].join("\n"),
  };
}

export async function sendTeamDeactivatedToTeam(to: string, teamName: string, contactUrl: string): Promise<void> {
  await send(to, buildTeamDeactivatedTeamEmail({ teamName, contactUrl }));
}

// ---------------------------------------------------------------------------
// 15. Team deactivated (to Dioshift)
// ---------------------------------------------------------------------------

export interface TeamDeactivatedNotice {
  teamName: string;
  actorEmail: string;
  clientsMoved: number;
  /** The team the clients moved to, or null for House. */
  movedToName: string | null;
  teamUrl: string;
}

export function buildTeamDeactivatedDioshiftEmail(n: TeamDeactivatedNotice): BuiltEmail {
  const subject = `Team deactivated: ${n.teamName}`;
  const moved = `${n.clientsMoved} ${n.clientsMoved === 1 ? "client" : "clients"} moved to ${n.movedToName ?? "House"}.`;
  const lead = `${n.teamName} was deactivated by ${n.actorEmail}. ${moved}`;
  return {
    subject,
    html: emailLayout({
      heading: subject,
      body: block([`<p style="${P}">${escapeHtml(lead)}</p>`, `<p style="${P}">${emailButton("Open the team", n.teamUrl)}</p>`]),
      footer: "Sent to SIGNUP_NOTIFY_EMAILS.",
    }),
    text: [subject, "", lead, "", n.teamUrl].join("\n"),
  };
}

export async function sendTeamDeactivatedToDioshift(n: TeamDeactivatedNotice): Promise<void> {
  const to = notifyEmails();
  if (to.length === 0) throw new Error("SIGNUP_NOTIFY_EMAILS has no addresses.");
  await send(to, buildTeamDeactivatedDioshiftEmail(n));
}
