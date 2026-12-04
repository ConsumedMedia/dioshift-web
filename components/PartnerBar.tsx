import { cookies } from "next/headers";
import { REF_COOKIE } from "@/lib/attribution";
import { partnerNamesFromCookie } from "@/lib/partner-names";
import { partnerBarText } from "@/lib/teams/names";

/*
 * The slim bar above the navbar on every public page while a valid ds_ref
 * cookie is set (plan 4.5): "You're working with Mike Smith, Saga".
 *
 * Rendered inside <Suspense fallback={null}> in app/(site)/layout.tsx, so the
 * static shell of every page stays prerendered and only this streams in.
 * With no cookie it returns null without touching the database. With one,
 * the names come from a short-lived cache keyed by member id.
 *
 * Fixed height (h-8) and at the very top, above the sticky navbar, so the
 * content it pushes down when it streams in moves only once and only 32px.
 */
export async function PartnerBar() {
  const value = (await cookies()).get(REF_COOKIE)?.value;
  if (!value) return null;
  const names = await partnerNamesFromCookie(value);
  const text = names ? partnerBarText(names) : null;
  if (!text) return null;

  return (
    <div
      role="note"
      className="relative z-[51] flex h-8 items-center justify-center border-b border-accent/25 bg-accent/[0.1] px-4 text-center text-[13px] font-medium text-text"
    >
      <span className="truncate">{text}</span>
    </div>
  );
}
