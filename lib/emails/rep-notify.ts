import "server-only";
import {
  buildInactiveRepSignupEmail,
  buildSignupStartedEmail,
  repEmailClient,
  sendRepEmail,
  type BuiltEmail,
  type RepEmailClient,
} from "@/lib/emails/reps";
import type { SignupRow } from "@/lib/signups";
import { getSiteUrl } from "@/lib/site-url";
import { loadOwner, ownerRecipients, type Owner } from "@/lib/teams/owners";

/*
 * Sends a rep email about a client to whoever owns it now (the rep, with the
 * team admins copied). Never throws: every failure is logged, and the action
 * that called it carries on. House clients get nothing.
 */

type ClientRow = Pick<
  SignupRow,
  "id" | "team_id" | "rep_id" | "business_name" | "contact_name" | "email" | "phone" | "package_id" | "impressions" | "monthly_price_cents"
>;

export async function notifyClientOwner(
  row: ClientRow,
  build: (client: RepEmailClient, portalUrl: string) => BuiltEmail,
  what: string,
  /** Pass it when the caller already loaded it. */
  owner?: Owner | null,
): Promise<void> {
  if (!row.team_id) return;
  try {
    const resolved = owner === undefined ? await loadOwner(row.team_id, row.rep_id) : owner;
    const recipients = ownerRecipients(resolved);
    if (!recipients) return;
    await sendRepEmail(recipients, build(repEmailClient(row), `${getSiteUrl()}/portal`));
  } catch (err) {
    console.error(`[rep-email] Could not send the "${what}" email for signup ${row.id}:`, err);
  }
}

/**
 * Right after a signup row is created (plan 5.1): email 3 to the rep and team
 * admins, or email 12 to the team admins when it came through an inactive
 * rep's link.
 */
export async function notifySignupStarted(row: ClientRow & Pick<SignupRow, "attribution_source">, oldRepName: string | null): Promise<void> {
  if (!row.team_id) return;
  if (row.attribution_source === "inactive_rep_link") {
    await notifyClientOwner(
      { ...row, rep_id: null },
      (client, portalUrl) => buildInactiveRepSignupEmail(client, oldRepName ?? "a former rep", portalUrl),
      "signup through an inactive rep's link",
    );
    return;
  }
  await notifyClientOwner(row, buildSignupStartedEmail, "client started signup");
}
