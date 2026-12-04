"use client";

import { useRouter } from "next/navigation";
import { adminButton, selectClass } from "@/components/admin/ui";
import { CHOOSE_PACKAGE } from "@/lib/rep-links";

/*
 * Picks whose link (team admins only) and which package. A GET form, so the
 * choice lives in the URL; with JavaScript each change shows the new link
 * right away. The link itself is always built on the server.
 */

export function LinkPicker({
  members,
  memberId,
  packages,
  packageId,
}: {
  /** Only passed to team admins with more than one member to pick from. */
  members: { id: string; label: string }[] | null;
  memberId: string;
  packages: { id: string; label: string }[];
  /** A package id, or CHOOSE_PACKAGE for "Let the client choose". */
  packageId: string;
}) {
  const router = useRouter();

  const go = (form: HTMLFormElement) => {
    const params = new URLSearchParams();
    for (const [key, value] of new FormData(form)) if (typeof value === "string" && value) params.set(key, value);
    router.replace(`/portal/sell/link?${params.toString()}`, { scroll: false });
  };

  return (
    <form
      action="/portal/sell/link"
      method="get"
      onSubmit={(e) => {
        e.preventDefault();
        go(e.currentTarget);
      }}
      className="grid gap-3 sm:grid-cols-2"
    >
      {members && (
        <label className="block text-sm">
          <span className="mb-1 block text-xs font-medium text-text-muted">Whose link</span>
          <select
            name="member"
            defaultValue={memberId}
            onChange={(e) => e.currentTarget.form && go(e.currentTarget.form)}
            className={`${selectClass} w-full`}
          >
            {members.map((m) => (
              <option key={m.id} value={m.id}>
                {m.label}
              </option>
            ))}
          </select>
        </label>
      )}
      <label className={members ? "block text-sm" : "block text-sm sm:col-span-2"}>
        <span className="mb-1 block text-xs font-medium text-text-muted">Where the link goes</span>
        <select
          name="package"
          defaultValue={packageId}
          onChange={(e) => e.currentTarget.form && go(e.currentTarget.form)}
          className={`${selectClass} w-full`}
        >
          <option value={CHOOSE_PACKAGE}>Let the client choose (homepage)</option>
          {packages.map((p) => (
            <option key={p.id} value={p.id}>
              {p.label}
            </option>
          ))}
        </select>
      </label>
      <noscript>
        <button type="submit" className={adminButton("secondary")}>
          Show link
        </button>
      </noscript>
    </form>
  );
}
