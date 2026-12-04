import Link from "next/link";
import { adminIcons } from "@/components/admin/icons";
import { Panel, adminButton } from "@/components/admin/ui";

/** Not in your team, or not a real id. Renders inside the portal layout. */
export default function TeamMemberNotFound() {
  return (
    <Panel className="mx-auto mt-4 max-w-md px-5 py-8 text-center">
      <p className="text-base font-semibold text-text">Not found</p>
      <p className="mt-1 text-sm text-text-dim">This link may be old.</p>
      <Link href="/portal/team" className={adminButton("secondary", "mt-5")}>
        <span className="[&_svg]:size-4">{adminIcons.back}</span>
        Back to team
      </Link>
    </Panel>
  );
}
