import type { ReactNode } from "react";
import { Couch } from "@/components/visuals/HeroMedia";
import { InView } from "@/components/visuals/InView";
import { TvFrame } from "@/components/visuals/TvFrame";
import { cn } from "@/lib/cn";

/**
 * Side by side: a phone feed with a tiny ad scrolling past, and a living room
 * TV with the ad filling the screen. Drawn in HTML and CSS. The feed and the
 * thumb move only while on screen, and hold still under reduced motion (see
 * app/visuals.css). The drawings are decorative; the captions carry the point.
 */
export function ScreenComparison({ className }: { className?: string }) {
  return (
    <div className={cn("grid gap-6 md:grid-cols-2", className)}>
      <Panel
        tone="muted"
        label="On a phone"
        caption="Your ad competes with a thumb. It's one small square in a fast feed, and it's gone with a flick."
      >
        <Phone />
      </Panel>
      <Panel
        tone="accent"
        label="On TV"
        caption="Your ad has the room. It fills the biggest screen in the house while people sit back and watch."
      >
        <LivingRoomTv />
      </Panel>
    </div>
  );
}

function Panel({
  tone,
  label,
  caption,
  children,
}: {
  tone: "muted" | "accent";
  label: string;
  caption: string;
  children: ReactNode;
}) {
  const accent = tone === "accent";
  return (
    <figure
      className={cn(
        "overflow-hidden rounded-2xl border bg-linear-to-b from-white/[0.035] to-white/[0.01]",
        accent ? "border-accent/40" : "border-border",
      )}
    >
      <InView
        aria-hidden
        className="relative flex aspect-[4/3] items-center justify-center overflow-hidden border-b border-border"
      >
        {children}
      </InView>
      <figcaption className="p-6 sm:p-7">
        <p
          className={cn(
            "text-xs font-semibold uppercase tracking-[0.18em]",
            accent ? "text-accent-soft" : "text-text-muted",
          )}
        >
          {label}
        </p>
        <p className="mt-2 leading-relaxed text-text-dim">{caption}</p>
      </figcaption>
    </figure>
  );
}

/* ---------- Phone ---------- */

function Phone() {
  return (
    <div className="relative h-[84%] aspect-[9/18] rounded-[22px] border border-white/12 bg-[#07080b] p-[5px] shadow-[0_24px_60px_-20px_rgba(0,0,0,0.9),inset_0_1px_0_rgba(255,255,255,0.06)]">
      <div className="@container relative h-full overflow-hidden rounded-[17px] bg-[#0d0f14]">
        <div className="feed-scroll anim-loop">
          <FeedItems />
          <FeedItems />
        </div>
        {/* Top and bottom fades, plus the camera cutout */}
        <div className="absolute inset-x-0 top-0 h-[9%] bg-linear-to-b from-[#0d0f14] to-transparent" />
        <div className="absolute inset-x-0 bottom-0 h-[9%] bg-linear-to-t from-[#0d0f14] to-transparent" />
        <div className="absolute top-[2.5%] left-1/2 h-[2.6%] w-[30%] -translate-x-1/2 rounded-full bg-black" />
        {/* A thumb flicking the feed upward */}
        <div className="thumb-swipe anim-loop absolute right-[10%] bottom-[14%] h-[17%] w-[26%] rounded-[50%] bg-white/25 blur-[1px]" />
      </div>
    </div>
  );
}

/** One run of the feed. Rendered twice so the scroll loops without a seam. */
function FeedItems() {
  return (
    <div className="space-y-[6cqw] px-[6cqw] pt-[14cqw] pb-[6cqw]">
      <Post media="bg-[linear-gradient(140deg,#2a3348,#161b27)]" />
      <Post media="bg-[linear-gradient(140deg,#3b2f45,#1a1624)]" short />
      {/* The ad: small, labeled, easy to scroll past */}
      <div className="rounded-[4cqw] border border-white/10 bg-white/[0.03] p-[4cqw]">
        <p className="text-[6cqw] leading-none font-medium text-white/40">Sponsored</p>
        <div className="mt-[3cqw] flex items-center gap-[4cqw]">
          <div className="flex aspect-square w-[30%] items-center justify-center rounded-[2.5cqw] bg-linear-to-br from-accent to-accent-2 text-[6cqw] leading-none font-bold text-white">
            Ad
          </div>
          <div className="flex-1 space-y-[2.5cqw]">
            <div className="h-[3cqw] w-[85%] rounded-full bg-white/20" />
            <div className="h-[3cqw] w-[55%] rounded-full bg-white/10" />
          </div>
        </div>
      </div>
      <Post media="bg-[linear-gradient(140deg,#24382f,#141c19)]" />
      <Post media="bg-[linear-gradient(140deg,#3a3326,#1b1812)]" short />
    </div>
  );
}

function Post({ media, short }: { media: string; short?: boolean }) {
  return (
    <div>
      <div className="flex items-center gap-[3cqw]">
        <div className="size-[9cqw] rounded-full bg-white/15" />
        <div className="flex-1 space-y-[2cqw]">
          <div className="h-[2.6cqw] w-[50%] rounded-full bg-white/20" />
          <div className="h-[2.6cqw] w-[30%] rounded-full bg-white/10" />
        </div>
      </div>
      <div className={cn("mt-[3cqw] rounded-[3cqw]", short ? "aspect-[4/3]" : "aspect-square", media)} />
      <div className="mt-[3cqw] flex gap-[3cqw]">
        <div className="size-[5cqw] rounded-full bg-white/12" />
        <div className="size-[5cqw] rounded-full bg-white/12" />
        <div className="size-[5cqw] rounded-full bg-white/12" />
      </div>
    </div>
  );
}

/* ---------- TV ---------- */

function LivingRoomTv() {
  return (
    <div className="relative flex w-[80%] flex-col items-center">
      {/* Screen glow on the wall */}
      <div className="absolute -inset-x-[8%] top-[4%] bottom-[30%] rounded-[50%] bg-[radial-gradient(closest-side,rgba(79,142,255,0.3),rgba(167,139,250,0.08)_60%,transparent)] blur-2xl" />
      <TvFrame size="sm" className="relative w-full">
        <TvAd />
      </TvFrame>
      <Couch className="relative mt-[6%] w-[96%]" />
    </div>
  );
}

/** A full-screen ad for "your business", sized in cqw to the TV screen. */
function TvAd() {
  return (
    <div className="absolute inset-0">
      <div className="absolute inset-0 bg-[radial-gradient(120%_90%_at_15%_0%,rgba(79,142,255,0.55),transparent_55%),radial-gradient(90%_80%_at_100%_100%,rgba(167,139,250,0.42),transparent_60%),linear-gradient(160deg,#0f1a36,#0a0d18_70%)]" />
      <div className="absolute -right-[8%] -bottom-[30%] aspect-square w-[55%] rounded-full border border-white/10 bg-[radial-gradient(circle_at_35%_30%,rgba(240,192,96,0.5),rgba(240,192,96,0.05)_60%)]" />

      <div className="absolute inset-0 flex flex-col items-center justify-center px-[8%] pb-[3%] text-center">
        <p className="text-[2.8cqw] font-semibold tracking-[0.22em] text-accent-soft uppercase">
          Now serving your area
        </p>
        <p className="mt-[2cqw] font-display text-[9cqw] leading-[0.95] font-extrabold tracking-[-0.02em] text-white">
          Your Business
        </p>
        <p className="mt-[2.4cqw] text-[3.2cqw] font-medium text-white/75">
          Full screen, in their living room.
        </p>
      </div>

      {/* Streaming ad chrome */}
      <div className="absolute top-[6%] left-[4.5%] flex items-center gap-[1.2cqw] rounded-[1cqw] bg-black/50 px-[1.8cqw] py-[0.9cqw] text-[2.6cqw] leading-none font-semibold tracking-wide text-white/90">
        <span className="size-[1.3cqw] rounded-full bg-gold" />
        Ad
      </div>
      <div className="absolute inset-x-[4.5%] bottom-[5.5%] h-[max(2px,0.8cqw)] overflow-hidden rounded-full bg-white/15">
        <div className="ad-progress anim-loop h-full rounded-full bg-gold" />
      </div>
    </div>
  );
}
