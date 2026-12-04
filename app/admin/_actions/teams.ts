"use server";

import { refresh } from "next/cache";
import { redirect } from "next/navigation";
import { requireAdmin } from "@/lib/admin/auth";
import { sendMemberAdded, sendTeamDeactivatedToDioshift, sendTeamDeactivatedToTeam } from "@/lib/emails/teams";
import { getSiteUrl } from "@/lib/site-url";
import { formFields, toFormState, type FormState } from "@/lib/teams/form-state";
import {
  changeMemberEmail,
  changeMemberSlug,
  createTeam,
  deactivateTeam,
  inviteMember,
  reactivateTeam,
  renameTeam,
  setDefaultShare,
  setMemberActive,
  setMemberRole,
  setPaymentContact,
  updateMemberProfile,
} from "@/lib/teams/mutations";
import type { AdminActor } from "@/lib/teams/permissions";

/*
 * Dioshift admin actions on teams and members (/admin/teams). Each one calls
 * requireAdmin() first, then the shared write in lib/teams/mutations.ts,
 * then sends any email. A failed email never undoes the change; it is
 * logged and the message says so.
 */

async function adminActor(): Promise<AdminActor> {
  const session = await requireAdmin();
  return { kind: "admin", email: session.email };
}

export async function createTeamAction(_prev: FormState, formData: FormData): Promise<FormState> {
  const actor = await adminActor();
  const result = await createTeam(actor, formFields(formData, ["name", "wholesaleCpm", "adminName", "adminEmail"]));
  if (!result.ok) return toFormState(result);

  try {
    await sendMemberAdded({
      to: result.data.adminEmail,
      teamName: result.data.teamName,
      role: "team_admin",
      addedByName: null,
      loginUrl: `${getSiteUrl()}/login`,
    });
  } catch (err) {
    console.error("[teams] Could not send the team admin's welcome email:", err);
  }
  redirect(`/admin/teams/${result.data.teamId}`);
}

export async function renameTeamAction(_prev: FormState, formData: FormData): Promise<FormState> {
  const result = await renameTeam(await adminActor(), formFields(formData, ["teamId", "name"]));
  if (result.ok) refresh();
  return toFormState(result);
}

export async function setPaymentContactAction(_prev: FormState, formData: FormData): Promise<FormState> {
  const result = await setPaymentContact(await adminActor(), formFields(formData, ["teamId", "email"]));
  if (result.ok) refresh();
  return toFormState(result);
}

export async function setDefaultShareAction(_prev: FormState, formData: FormData): Promise<FormState> {
  const result = await setDefaultShare(await adminActor(), formFields(formData, ["teamId", "percent"]));
  if (result.ok) refresh();
  return toFormState(result);
}

export async function inviteMemberAction(_prev: FormState, formData: FormData): Promise<FormState> {
  const result = await inviteMember(await adminActor(), formFields(formData, ["teamId", "name", "email", "phone", "role"]));
  if (!result.ok) return toFormState(result);
  refresh();
  try {
    await sendMemberAdded({
      to: result.data.member.email,
      teamName: result.data.teamName,
      role: result.data.member.role,
      addedByName: null,
      loginUrl: `${getSiteUrl()}/login`,
    });
  } catch (err) {
    console.error("[teams] Could not send the welcome email:", err);
    return { status: "ok", message: `Added ${result.data.member.display_name}, but the email to them didn't send. Tell them to sign in at /login.` };
  }
  return toFormState(result);
}

export async function updateMemberProfileAction(_prev: FormState, formData: FormData): Promise<FormState> {
  const result = await updateMemberProfile(await adminActor(), formFields(formData, ["memberId", "name", "phone"]));
  if (result.ok) refresh();
  return toFormState(result);
}

export async function setMemberActiveAction(_prev: FormState, formData: FormData): Promise<FormState> {
  const result = await setMemberActive(await adminActor(), formFields(formData, ["memberId", "active"]));
  if (result.ok) refresh();
  return toFormState(result);
}

export async function setMemberRoleAction(_prev: FormState, formData: FormData): Promise<FormState> {
  const result = await setMemberRole(await adminActor(), formFields(formData, ["memberId", "role"]));
  if (result.ok) refresh();
  return toFormState(result);
}

export async function changeMemberEmailAction(_prev: FormState, formData: FormData): Promise<FormState> {
  const result = await changeMemberEmail(await adminActor(), formFields(formData, ["memberId", "email"]));
  if (result.ok) refresh();
  return toFormState(result);
}

export async function changeMemberSlugAction(_prev: FormState, formData: FormData): Promise<FormState> {
  const result = await changeMemberSlug(await adminActor(), formFields(formData, ["memberId", "slug"]));
  if (result.ok) refresh();
  return toFormState(result);
}

export async function deactivateTeamAction(_prev: FormState, formData: FormData): Promise<FormState> {
  const actor = await adminActor();
  const result = await deactivateTeam(actor, formFields(formData, ["teamId", "moveTo"]));
  if (!result.ok) return toFormState(result);
  refresh();

  const { team, clientsMoved, movedToName, teamAdminEmails } = result.data;
  const site = getSiteUrl();
  let failed = 0;
  for (const to of teamAdminEmails) {
    try {
      await sendTeamDeactivatedToTeam(to, team.name, `${site}/contact`);
    } catch (err) {
      failed++;
      console.error("[teams] Could not send the team deactivated email to a team admin:", err);
    }
  }
  try {
    await sendTeamDeactivatedToDioshift({
      teamName: team.name,
      actorEmail: actor.email,
      clientsMoved,
      movedToName,
      teamUrl: `${site}/admin/teams/${team.id}`,
    });
  } catch (err) {
    failed++;
    console.error("[teams] Could not send the team deactivated notice to Dioshift:", err);
  }
  return {
    status: "ok",
    message: failed ? `${result.message} Some emails didn't send; check the server logs.` : `${result.message} The team's admins were emailed.`,
  };
}

export async function reactivateTeamAction(_prev: FormState, formData: FormData): Promise<FormState> {
  const result = await reactivateTeam(await adminActor(), formFields(formData, ["teamId"]));
  if (result.ok) refresh();
  return toFormState(result);
}
