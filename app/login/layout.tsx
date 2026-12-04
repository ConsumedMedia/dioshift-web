import type { Metadata, Viewport } from "next";
import Link from "next/link";

/** Shared sign-in for Dioshift admins, team admins and reps. Private, never indexed. */
export const metadata: Metadata = {
  title: { default: "Sign in", template: "%s | Dioshift" },
  robots: { index: false, follow: false, nocache: true, googleBot: { index: false, follow: false } },
  // Not "no-referrer": that makes browsers send Origin: null and breaks Server Actions (see proxy.ts).
  referrer: "same-origin",
};

export const viewport: Viewport = {
  viewportFit: "cover",
  themeColor: "#0a0b0f",
  colorScheme: "dark",
};

/** Centered card for the sign-in screens. No panel chrome: you aren't signed in yet. */
export default function LoginLayout({ children }: LayoutProps<"/login">) {
  return (
    <main className="relative z-10 flex min-h-dvh flex-1 flex-col items-center justify-center px-4 py-12">
      <Link
        href="/login"
        className="mb-8 inline-flex items-center gap-2.5 font-logo text-[19px] font-extrabold tracking-[-0.5px] text-text"
      >
        <span aria-hidden className="size-[9px] rounded-full bg-accent shadow-[0_0_12px_rgba(79,142,255,0.7)]" />
        Dioshift
      </Link>
      <div className="w-full max-w-sm rounded-2xl border border-border bg-surface/80 p-6 shadow-[0_20px_60px_-30px_rgba(0,0,0,0.8)]">
        {children}
      </div>
    </main>
  );
}
