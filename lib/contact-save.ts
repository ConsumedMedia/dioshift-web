import "server-only";
import { ownerColumns, type Attribution } from "@/lib/attribution";
import type { ContactData } from "@/lib/contact-schema";
import { getSupabaseAdmin } from "@/lib/supabase-admin";
import { soldByLabel } from "@/lib/teams/names";

/*
 * Contact form messages (plan 4.6, item 4). A visitor who came through a rep
 * link is saved with that team and rep, so the message reaches them too.
 */

/** Saves the message for /admin/messages. Returns its id, or null if saving failed (logged, never thrown). */
export async function saveContactMessage(data: ContactData, attribution: Attribution | null): Promise<string | null> {
  try {
    const { data: row, error } = await getSupabaseAdmin()
      .from("contact_messages")
      .insert({
        name: data.name,
        business_name: data.businessName,
        email: data.email,
        phone: data.phone || null,
        message: data.message,
        ...ownerColumns(attribution),
      })
      .select("id")
      .single<{ id: string }>();
    if (error) {
      console.error("[contact] Could not save the message to contact_messages:", error.message);
      return null;
    }
    return row.id;
  } catch (err) {
    console.error("[contact] Could not save the message to contact_messages:", err);
    return null;
  }
}

/** "Came through" on Dioshift's copy: "Mike Smith (Saga)", or the team when the rep is no longer active. Null for House. */
export function cameThroughLabel(attribution: Attribution | null): string | null {
  if (!attribution) return null;
  if (attribution.inactive) {
    return `${soldByLabel({ teamName: attribution.team.name, repName: null })} (old link of ${attribution.member.displayName})`;
  }
  return soldByLabel({ teamName: attribution.team.name, repName: attribution.member.displayName });
}
