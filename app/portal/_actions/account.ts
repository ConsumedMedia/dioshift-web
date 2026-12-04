"use server";

import { refresh } from "next/cache";
import { requirePortal } from "@/lib/auth/portal";
import { memberActor } from "@/lib/auth/portal-session";
import { formFields, toFormState, type FormState } from "@/lib/teams/form-state";
import { updateMemberProfile } from "@/lib/teams/mutations";

/** Your own name and phone (/portal/account). Always the signed-in member: an id in the form is ignored. */
export async function updateMyProfile(_prev: FormState, formData: FormData): Promise<FormState> {
  const session = await requirePortal();
  const result = await updateMemberProfile(memberActor(session), {
    ...formFields(formData, ["name", "phone"]),
    memberId: session.memberId,
  });
  if (result.ok) refresh();
  return toFormState(result);
}
