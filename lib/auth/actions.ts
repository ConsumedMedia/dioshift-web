"use server";

import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { after } from "next/server";
import { z } from "zod";
import { endAdminSession, startAdminSession } from "@/lib/admin/auth";
import { consumeSignInToken, sendSignInLinkIfAccount } from "@/lib/auth/login";
import { endPortalSession, startPortalSession } from "@/lib/auth/portal";
import { clientIp, isWithinRateLimit } from "@/lib/rate-limit";
import { getSupabaseAdmin } from "@/lib/supabase-admin";

/*
 * Shared sign-in and sign-out for /login (Dioshift admins, team admins and
 * reps). These are the only actions that don't call requireAdmin() or
 * requirePortal(): you can't be signed in yet when asking for a link, and
 * signing out only clears your own cookies.
 */

export type RequestLinkState = { status: "idle" } | { status: "sent" } | { status: "invalid"; error: string };

const emailSchema = z.object({
  email: z.string().trim().min(1).max(254).pipe(z.email()),
});

/**
 * Always answers "sent" for a well formed email, whether or not it has an
 * account, and even when rate limited. The lookup and email run after the
 * response (after()), so response time doesn't give it away either.
 */
export async function requestSignInLink(_prev: RequestLinkState, formData: FormData): Promise<RequestLinkState> {
  const parsed = emailSchema.safeParse({ email: formData.get("email") });
  if (!parsed.success) return { status: "invalid", error: "Enter a valid email address." };

  const allowed = await isWithinRateLimit("adminLogin", clientIp(await headers()));
  if (!allowed) {
    console.warn("[auth] Sign-in link rate limit hit.");
    return { status: "sent" };
  }

  const email = parsed.data.email;
  after(async () => {
    try {
      await sendSignInLinkIfAccount(email);
    } catch (err) {
      console.error("[auth] Could not send a sign-in link:", err);
    }
  });
  return { status: "sent" };
}

export type ConfirmState = { status: "idle" } | { status: "error"; reason: "expired" | "used" | "invalid" | "unavailable" };

/**
 * The confirm page's POST. Signing in never happens on a GET (email scanners
 * open links). An admin gets the admin cookie (exactly as before) and any
 * portal cookie is cleared; a member gets the portal cookie and any admin
 * cookie is cleared.
 */
export async function confirmSignIn(_prev: ConfirmState, formData: FormData): Promise<ConfirmState> {
  const token = formData.get("token");
  let destination: "/admin" | "/portal";
  try {
    const result = await consumeSignInToken(token);
    if (!result.ok) return { status: "error", reason: result.reason };
    const { account } = result;

    if (account.kind === "admin") {
      await startAdminSession(account.email);
      await endPortalSession();
      destination = "/admin";
    } else {
      await startPortalSession(account.email, account.member.id);
      await endAdminSession();
      const { error } = await getSupabaseAdmin()
        .from("reseller_members")
        .update({ last_sign_in_at: new Date().toISOString() })
        .eq("id", account.member.id);
      if (error) console.error("[auth] Could not record last sign-in:", error.message);
      destination = "/portal";
    }
  } catch (err) {
    console.error("[auth] Sign-in failed:", err);
    return { status: "error", reason: "unavailable" };
  }
  redirect(destination);
}

/** One sign-out for everyone: clears both cookies. */
export async function signOut(): Promise<void> {
  await endAdminSession();
  await endPortalSession();
  redirect("/login");
}
