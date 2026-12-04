"use server";

import { refresh } from "next/cache";
import { requireTeamAdmin } from "@/lib/auth/portal";
import { memberActor } from "@/lib/auth/portal-session";
import { sendMemberAdded } from "@/lib/emails/teams";
import { getSiteUrl } from "@/lib/site-url";
import { formFields, toFormState, type FormState } from "@/lib/teams/form-state";
import { inviteMember, renameTeam, setDefaultShare, setMemberActive, updateMemberProfile } from "@/lib/teams/mutations";

/*
 * Team admin actions (/portal/team). Each one calls requireTeamAdmin() first.
 * The team is always the session's team: a teamId in the form is ignored.
 * Member targets are checked against the session's team inside the shared
 * write (lib/teams/mutations.ts), along with the role rules (a team admin
 * can't edit, deactivate, promote or demote another team admin).
 */

export async function renameMyTeam(_prev: FormState, formData: FormData): Promise<FormState> {
  const session = await requireTeamAdmin();
  const result = await renameTeam(memberActor(session), { ...formFields(formData, ["name"]), teamId: session.teamId });
  if (result.ok) refresh();
  return toFormState(result);
}

export async function setMyTeamDefaultShare(_prev: FormState, formData: FormData): Promise<FormState> {
  const session = await requireTeamAdmin();
  const result = await setDefaultShare(memberActor(session), { ...formFields(formData, ["percent"]), teamId: session.teamId });
  if (result.ok) refresh();
  return toFormState(result);
}

export async function inviteTeamMember(_prev: FormState, formData: FormData): Promise<FormState> {
  const session = await requireTeamAdmin();
  const result = await inviteMember(memberActor(session), {
    ...formFields(formData, ["name", "email", "phone", "role"]),
    teamId: session.teamId,
  });
  if (!result.ok) return toFormState(result);
  refresh();
  try {
    await sendMemberAdded({
      to: result.data.member.email,
      teamName: result.data.teamName,
      role: result.data.member.role,
      addedByName: session.displayName,
      loginUrl: `${getSiteUrl()}/login`,
    });
  } catch (err) {
    console.error("[portal] Could not send the welcome email:", err);
    return { status: "ok", message: `Added ${result.data.member.display_name}, but the email to them didn't send. Tell them to sign in at /login.` };
  }
  return toFormState(result);
}

export async function updateTeamMemberProfile(_prev: FormState, formData: FormData): Promise<FormState> {
  const session = await requireTeamAdmin();
  const result = await updateMemberProfile(memberActor(session), formFields(formData, ["memberId", "name", "phone"]));
  if (result.ok) refresh();
  return toFormState(result);
}

export async function setTeamMemberActive(_prev: FormState, formData: FormData): Promise<FormState> {
  const session = await requireTeamAdmin();
  const result = await setMemberActive(memberActor(session), formFields(formData, ["memberId", "active"]));
  if (result.ok) refresh();
  return toFormState(result);
}
