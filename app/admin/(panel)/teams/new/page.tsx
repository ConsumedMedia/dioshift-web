import type { Metadata } from "next";
import Link from "next/link";
import { createTeamAction } from "@/app/admin/_actions/teams";
import { adminIcons } from "@/components/admin/icons";
import { PageHeader, Panel } from "@/components/admin/ui";
import { CreateTeamForm } from "@/components/teams/forms";
import { requireAdmin } from "@/lib/admin/auth";
import { formatCpm, priceBookCpmCents } from "@/lib/teams/rates";

export const metadata: Metadata = { title: "New team" };

export default async function NewTeamPage() {
  await requireAdmin();
  return (
    <>
      <Link href="/admin/teams" className="mb-3 inline-flex items-center gap-1 text-sm text-text-dim hover:text-text [&_svg]:size-4">
        {adminIcons.back}
        Teams
      </Link>
      <PageHeader title="New team" />
      <Panel className="max-w-lg px-4 py-4">
        <CreateTeamForm action={createTeamAction} retailCpm={formatCpm(priceBookCpmCents())} />
      </Panel>
    </>
  );
}
