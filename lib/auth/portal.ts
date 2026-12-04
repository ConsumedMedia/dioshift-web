import "server-only";
import { cookies } from "next/headers";
import { notFound, redirect } from "next/navigation";
import { connection } from "next/server";
import { cache } from "react";
import { loadPortalSession, type PortalSession } from "@/lib/auth/portal-session";
import { PORTAL_COOKIE, SESSION_MAX_AGE_SECONDS, signPortalToken } from "@/lib/auth/session-token";

/*
 * Portal access (team admins and reps). Same shape as lib/admin/auth.ts:
 * every portal page, Server Action and Route Handler calls requirePortal()
 * or requireTeamAdmin(). proxy.ts is only a first layer.
 */

export type { PortalSession } from "@/lib/auth/portal-session";

/**
 * The signed-in member, or null. Checked fresh on every request (deduplicated
 * per request only). connection() first, like getAdminSession: never runs in
 * a prerender or a prefetch.
 */
export const getPortalSession = cache(async (): Promise<PortalSession | null> => {
  await connection();
  const token = (await cookies()).get(PORTAL_COOKIE)?.value;
  return loadPortalSession(token);
});

/** Any signed-in member. Redirects to /login when signed out, deactivated or the team is off. */
export async function requirePortal(): Promise<PortalSession> {
  const session = await getPortalSession();
  if (!session) redirect("/login");
  return session;
}

/** A signed-in team admin. Reps get the normal 404, which doesn't confirm the page exists. */
export async function requireTeamAdmin(): Promise<PortalSession> {
  const session = await requirePortal();
  if (session.role !== "team_admin") notFound();
  return session;
}

/** Sets the portal cookie. Server Actions and Route Handlers only. */
export async function startPortalSession(email: string, memberId: string): Promise<void> {
  const token = await signPortalToken({ email, mid: memberId });
  (await cookies()).set(PORTAL_COOKIE, token, {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/",
    maxAge: SESSION_MAX_AGE_SECONDS,
  });
}

/** Clears the portal cookie. Server Actions and Route Handlers only. */
export async function endPortalSession(): Promise<void> {
  (await cookies()).delete({ name: PORTAL_COOKIE, path: "/" });
}
