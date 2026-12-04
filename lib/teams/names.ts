import { DEFAULT_TEAM_NAME } from "@/lib/teams/types";

/*
 * How a team and rep are named to visitors, clients and Dioshift (plan 4.5,
 * 4.7 and 6.3). Pure and free of server imports, so pages, emails and tests
 * all use the same wording. Names are never stored on clients: they are
 * looked up when shown, so a renamed rep or team shows the new name.
 */

/** False while the team still has the default name ("Team"). */
export function hasOwnTeamName(teamName: string | null | undefined): teamName is string {
  return typeof teamName === "string" && teamName.trim() !== "" && teamName !== DEFAULT_TEAM_NAME;
}

export interface PartnerNames {
  repName: string | null;
  teamName: string;
  /** The rep is no longer active, so the client is credited to the team only. */
  inactive: boolean;
}

/**
 * The slim bar on the public site:
 *   "You're working with Mike Smith, Saga"
 *   "You're working with Mike Smith"     (team still named "Team")
 *   "Your team: Saga"                     (rep no longer active)
 * Null when there is nothing worth showing (an inactive rep on a team that
 * still has the default name).
 */
export function partnerBarText(p: PartnerNames): string | null {
  if (p.inactive || !p.repName) return hasOwnTeamName(p.teamName) ? `Your team: ${p.teamName}` : null;
  return hasOwnTeamName(p.teamName) ? `You're working with ${p.repName}, ${p.teamName}` : `You're working with ${p.repName}`;
}

/** The signup form line: "Your rep: Mike Smith, Saga", same rules as the bar. */
export function repLineText(p: PartnerNames): string | null {
  if (p.inactive || !p.repName) return hasOwnTeamName(p.teamName) ? `Your team: ${p.teamName}` : null;
  return hasOwnTeamName(p.teamName) ? `Your rep: ${p.repName}, ${p.teamName}` : `Your rep: ${p.repName}`;
}

/**
 * "Sold by" for Dioshift: "Mike Smith (Saga)", "Saga, no rep" or "House".
 * Dioshift always sees the team's real name, even the default one.
 */
export function soldByLabel(owner: { teamName: string | null; repName: string | null }): string {
  if (!owner.teamName) return "House";
  return owner.repName ? `${owner.repName} (${owner.teamName})` : `${owner.teamName}, no rep`;
}

/** "Through a rep link", for history and the admin Sold by panel. */
export const ATTRIBUTION_SOURCE_LABELS: Record<string, string> = {
  house: "No rep link (House)",
  rep_link: "Rep link",
  invite: "Invite from a rep",
  rep_assisted: "Rep filled the form with the client",
  inactive_rep_link: "Link of a rep who is no longer active",
};

export const TERMS_VIA_LABELS: Record<string, string> = {
  client_self: "Client, on their own",
  rep_device: "Client, on the rep's device",
  client_email: "Client, from an emailed link",
};
