import Link from "next/link";
import { adminIcons } from "@/components/admin/icons";
import { Panel, adminButton } from "@/components/admin/ui";

/** Unknown or malformed client id. Renders inside the admin layout. */
export default function ClientNotFound() {
  return (
    <Panel className="mx-auto mt-4 max-w-md px-5 py-8 text-center">
      <p className="text-base font-semibold text-text">Client not found</p>
      <p className="mt-1 text-sm text-text-dim">This link may be old, or the client was removed.</p>
      <Link href="/admin/clients" className={adminButton("secondary", "mt-5")}>
        <span className="[&_svg]:size-4">{adminIcons.back}</span>
        Back to clients
      </Link>
    </Panel>
  );
}
