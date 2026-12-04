import Link from "next/link";
import { adminIcons } from "@/components/admin/icons";
import { Panel, adminButton } from "@/components/admin/ui";

/** Unknown or malformed team id. Renders inside the admin layout. */
export default function TeamNotFound() {
  return (
    <Panel className="mx-auto mt-4 max-w-md px-5 py-8 text-center">
      <p className="text-base font-semibold text-text">Team not found</p>
      <p className="mt-1 text-sm text-text-dim">This link may be old.</p>
      <Link href="/admin/teams" className={adminButton("secondary", "mt-5")}>
        <span className="[&_svg]:size-4">{adminIcons.back}</span>
        Back to teams
      </Link>
    </Panel>
  );
}
