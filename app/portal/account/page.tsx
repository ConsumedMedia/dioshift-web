import type { Metadata } from "next";
import { unstable_rethrow } from "next/navigation";
import { updateMyProfile } from "@/app/portal/_actions/account";
import { Field, FieldList, LoadError, PageHeader, Panel, PanelHeader } from "@/components/admin/ui";
import { ProfileForm } from "@/components/teams/forms";
import { requirePortal } from "@/lib/auth/portal";
import { signOut } from "@/lib/auth/actions";
import { getMyAccount, type PortalMemberView } from "@/lib/portal/data";
import { roleLabel } from "@/lib/teams/types";

export const metadata: Metadata = { title: "Account" };

export default async function PortalAccountPage() {
  const session = await requirePortal();

  let me: PortalMemberView;
  try {
    me = await getMyAccount(session);
  } catch (err) {
    unstable_rethrow(err);
    console.error("[portal] Account failed to load:", err);
    return (
      <>
        <PageHeader title="Account" />
        <LoadError what="your account" />
      </>
    );
  }

  return (
    <>
      <PageHeader title="Account" />
      <div className="grid gap-5 lg:grid-cols-2">
        <Panel className="self-start">
          <PanelHeader title="Your details" />
          <div className="px-4 py-4">
            <ProfileForm action={updateMyProfile} idPrefix="me" name={me.displayName} phone={me.phone} />
          </div>
        </Panel>

        <Panel className="self-start">
          <PanelHeader title="Sign-in" />
          <FieldList>
            <Field label="Email">{me.email}</Field>
            <Field label="Role">{roleLabel(session.teamName, me.role)}</Field>
          </FieldList>
          <div className="border-t border-border px-4 py-3">
            <p className="text-xs text-text-muted">To change your email, contact Dioshift.</p>
            <form action={signOut} className="mt-3">
              <button
                type="submit"
                className="inline-flex h-9 items-center rounded-lg border border-border-bright px-3 text-sm text-text-dim transition-colors hover:border-white/25 hover:text-text"
              >
                Sign out
              </button>
            </form>
          </div>
        </Panel>
      </div>
    </>
  );
}
