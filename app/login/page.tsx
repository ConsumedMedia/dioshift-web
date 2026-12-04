import type { Metadata } from "next";
import { redirect, unstable_rethrow } from "next/navigation";
import { Suspense } from "react";
import { LoginForm } from "@/components/auth/LoginForm";
import { getAdminSession } from "@/lib/admin/auth";
import { getPortalSession } from "@/lib/auth/portal";

export const metadata: Metadata = { title: "Sign in" };

export default function LoginPage() {
  return (
    <>
      <h1 className="text-lg font-semibold text-text">Sign in to Dioshift</h1>
      <p className="mb-5 mt-1 text-sm text-text-dim">Enter your email and we&apos;ll send you a sign-in link.</p>
      <LoginForm />
      <Suspense>
        <RedirectIfSignedIn />
      </Suspense>
    </>
  );
}

/** Already signed in (and still allowed)? Go straight in. */
async function RedirectIfSignedIn() {
  let destination: "/admin" | "/portal" | null = null;
  try {
    if (await getAdminSession()) destination = "/admin";
    else if (await getPortalSession()) destination = "/portal";
  } catch (err) {
    unstable_rethrow(err);
    console.error("[auth] Could not check the session on the login page:", err);
  }
  if (destination) redirect(destination);
  return null;
}
