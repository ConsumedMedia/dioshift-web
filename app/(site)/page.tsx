import type { Metadata } from "next";
import Link from "next/link";
import type { ReactNode } from "react";
import { AdRequirements } from "@/components/AdRequirements";
import { ComparisonTable } from "@/components/home/ComparisonTable";
import { FaqPreview } from "@/components/home/FaqPreview";
import { FinalCta } from "@/components/home/FinalCta";
import { IndustryGrid, IndustryGridFooter } from "@/components/IndustryGrid";
import { PositioningStrip } from "@/components/home/PositioningStrip";
import { PricingCalculator } from "@/components/home/PricingCalculator";
import { WhereYourAdRuns } from "@/components/home/WhereYourAdRuns";
import { JsonLd } from "@/components/JsonLd";
import { Button } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import { Section } from "@/components/ui/Section";
import { SectionHeading } from "@/components/ui/SectionHeading";
import { HeroMedia } from "@/components/visuals/HeroMedia";
import { HowItWorksStepper, type StepperStep } from "@/components/visuals/HowItWorksStepper";
import { WhoAndWhere } from "@/components/visuals/WhoAndWhere";
import { DEFAULT_DESCRIPTION, DEFAULT_TITLE, pageMetadata } from "@/lib/metadata";
import { serviceJsonLd } from "@/lib/structured-data";

export const metadata: Metadata = pageMetadata({
  title: DEFAULT_TITLE,
  absoluteTitle: true,
  description: DEFAULT_DESCRIPTION,
  path: "/",
});

/* ---------- Icons (inline, 24px, stroke) ---------- */

function Icon({ children }: { children: ReactNode }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.6}
      strokeLinecap="round"
      strokeLinejoin="round"
      className="size-5"
      aria-hidden
    >
      {children}
    </svg>
  );
}

const icons = {
  pin: (
    <Icon>
      <path d="M12 21s-7-6.2-7-11.5a7 7 0 0 1 14 0C19 14.8 12 21 12 21Z" />
      <circle cx="12" cy="9.5" r="2.5" />
    </Icon>
  ),
  screen: (
    <Icon>
      <rect x="2.5" y="4" width="19" height="13" rx="2" />
      <path d="M8 21h8M12 17v4" />
    </Icon>
  ),
  star: (
    <Icon>
      <path d="m12 3 2.7 5.6 6.1.9-4.4 4.3 1 6.1L12 17l-5.4 2.9 1-6.1-4.4-4.3 6.1-.9L12 3Z" />
    </Icon>
  ),
  calendar: (
    <Icon>
      <rect x="3" y="4.5" width="18" height="16" rx="2" />
      <path d="M3 9.5h18M8 3v3M16 3v3" />
    </Icon>
  ),
  unlock: (
    <Icon>
      <rect x="4" y="11" width="16" height="10" rx="2" />
      <path d="M8 11V7a4 4 0 0 1 7.5-2" />
    </Icon>
  ),
  eye: (
    <Icon>
      <path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12Z" />
      <circle cx="12" cy="12" r="3" />
    </Icon>
  ),
  check: (
    <svg viewBox="0 0 20 20" fill="currentColor" className="size-4 shrink-0" aria-hidden>
      <path
        fillRule="evenodd"
        d="M16.7 5.3a1 1 0 0 1 0 1.4l-8 8a1 1 0 0 1-1.4 0l-4-4a1 1 0 1 1 1.4-1.4L8 12.6l7.3-7.3a1 1 0 0 1 1.4 0Z"
        clipRule="evenodd"
      />
    </svg>
  ),
  arrow: (
    <svg viewBox="0 0 20 20" fill="currentColor" className="size-4" aria-hidden>
      <path
        fillRule="evenodd"
        d="M3 10a.75.75 0 0 1 .75-.75h10.6l-3.9-3.7a.75.75 0 1 1 1.04-1.1l5.25 5a.75.75 0 0 1 0 1.1l-5.25 5a.75.75 0 1 1-1.04-1.1l3.9-3.7H3.75A.75.75 0 0 1 3 10Z"
        clipRule="evenodd"
      />
    </svg>
  ),
};

/* ---------- Content ---------- */

const devices = [
  { name: "Smart TVs", detail: "The apps built right into the TV" },
  { name: "Streaming devices", detail: "Roku, Fire TV, Apple TV and the like" },
  { name: "Streaming apps", detail: "Hulu, Peacock, Paramount+, Sling, Tubi and more" },
];

const benefits = [
  {
    icon: icons.pin,
    title: "The right people, in the right places.",
    body: "Pick who sees your ad by age, household income and interests, then where by ZIP code, city or radius. You reach people likely to become customers, not just the right ZIP codes.",
  },
  {
    icon: icons.screen,
    title: "Full screen. Full attention.",
    body: "Your commercial fills the biggest screen in the house. Most streaming ads can't be skipped, so people see the whole spot.",
  },
  {
    icon: icons.star,
    title: "Big-screen credibility",
    body: "Being on TV still says something about a business. Now you can get there without paying big-network prices.",
  },
  {
    icon: icons.calendar,
    title: "One simple monthly plan",
    body: "Pick how many impressions you want each month. One price. No rate cards, no media math.",
  },
  {
    icon: icons.unlock,
    title: "No long-term contract",
    body: "Stay because it's working, not because you signed for a year. Cancel anytime. We ask for 30 days' notice.",
  },
  {
    icon: icons.eye,
    title: "Real viewers, not scrolling thumbs",
    body: "People sit down to watch streaming TV. Your ad plays during the show they picked, not between swipes on a phone.",
  },
];

const steps: StepperStep[] = [
  {
    title: "Pick your package",
    body: "Choose a monthly impression level that fits your budget.",
    visual: "plan",
  },
  {
    title: "Send your commercial",
    body: "Upload your :30 spot. No commercial yet? Tell us and we'll talk through options.",
    visual: "upload",
  },
  {
    title: "We target and launch",
    body: "We aim your ad at the people you want, like adults 35 to 64 who are into home improvement, inside the area you serve. Then we place it in the breaks of the games, news and shows they stream, and get it running.",
    extra: <WhoAndWhere className="mt-8 border-t border-border pt-8" />,
  },
];

/* ---------- Page ---------- */

export default function HomePage() {
  return (
    <>
      <JsonLd data={serviceJsonLd()} />
      <Hero />
      <PositioningStrip />
      <WhatIsStreaming />
      <WhereYourAdRuns />
      <Benefits />
      <WhoItsFor />
      <HowItWorks />
      <Pricing />
      <ComparisonTable />
      <AdRequirements className="pt-0 sm:pt-0" />
      <FaqPreview />
      <FinalCta />
    </>
  );
}

function Hero() {
  return (
    <section data-sticky-cta-start className="relative overflow-hidden pt-14 pb-14 sm:pt-20 sm:pb-20">
      <div
        aria-hidden
        className="pointer-events-none absolute top-[-20%] left-1/2 h-[600px] w-[900px] -translate-x-1/2 rounded-full bg-[radial-gradient(closest-side,rgba(79,142,255,0.16),transparent)]"
      />
      <div className="relative mx-auto grid w-full max-w-6xl items-center gap-14 px-4 sm:px-6 lg:grid-cols-[1.05fr_1fr] lg:gap-10 lg:px-8">
        <div className="text-center lg:text-left">
          <p className="mx-auto inline-flex items-center gap-2 rounded-full border border-accent/25 bg-accent-glow px-3 py-1 text-xs font-medium text-accent-soft lg:mx-0">
            <span className="size-1.5 rounded-full bg-accent shadow-[0_0_8px_var(--color-accent)]" />
            Streaming TV ads for local businesses
          </p>
          <h1 className="mt-6 font-display text-[2.6rem] leading-[1.02] font-extrabold tracking-[-0.03em] text-balance sm:text-6xl lg:text-[4rem] xl:text-[4.25rem]">
            {/* Fixed desktop breaks so the fallback font and Geist both set 3 lines (no shift on swap). */}
            Put your <br className="hidden lg:inline" />
            business on <br className="hidden lg:inline" />
            the{" "}
            <span className="bg-linear-to-r from-accent-soft via-accent to-accent-2 bg-clip-text text-transparent">
              big screen.
            </span>
          </h1>
          <p className="mx-auto mt-6 max-w-xl text-lg leading-relaxed text-pretty text-text-dim lg:mx-0">
            Your commercial plays in the ad breaks of the sports, news and shows people already
            watch, streamed on apps like Hulu, Peacock and ESPN right on their TV. We target your
            area and the customers you want, for a fraction of what traditional TV costs.
          </p>
          <div className="mt-9 flex flex-col justify-center gap-3 sm:flex-row lg:justify-start">
            <Button href="/signup" size="lg">
              Get Started
            </Button>
            <Button href="/#pricing" variant="secondary" size="lg">
              See Pricing
            </Button>
          </div>
          <p className="mt-6 text-sm text-text-muted">
            Monthly plans. No long-term contract.
          </p>
        </div>

        <HeroMedia />
      </div>
    </section>
  );
}

function WhatIsStreaming() {
  return (
    <Section className="border-t border-border">
      <div className="grid gap-12 lg:grid-cols-2 lg:gap-16">
        <SectionHeading
          align="left"
          eyebrow="What is streaming TV advertising?"
          title="TV ads, without buying the whole city."
        />
        <div className="space-y-5 text-base leading-relaxed text-text-dim sm:text-lg">
          <p>
            People still watch the same TV. Same networks, same games, same evening news. They
            just stream it through an app now instead of a cable box. Streaming TV advertising puts
            your commercial in those same commercial breaks.
          </p>
          <p>
            With cable or broadcast, you pay to reach everyone in range, whether they could ever be
            a customer or not. Streaming works differently. You choose who sees your ad, by age,
            income and interests, and where, down to the ZIP codes you serve.
          </p>
          <p className="text-sm text-text-muted">
            You might hear it called CTV (connected TV) or OTT. Same idea.
          </p>
          <p>
            <Link
              href="/streaming-tv-advertising"
              className="inline-flex items-center gap-1.5 text-sm font-medium text-accent-soft transition-colors hover:text-text sm:text-base"
            >
              Learn how streaming TV advertising works {icons.arrow}
            </Link>
          </p>
        </div>
      </div>

      <ul className="mt-14 grid gap-4 sm:grid-cols-3">
        {devices.map((d) => (
          <li key={d.name}>
            <Card className="h-full">
              <span className="flex size-10 items-center justify-center rounded-xl border border-border-bright bg-surface-2 text-accent-soft">
                {icons.screen}
              </span>
              <h3 className="mt-5 font-display text-lg font-semibold">{d.name}</h3>
              <p className="mt-1.5 text-sm text-text-dim">{d.detail}</p>
            </Card>
          </li>
        ))}
      </ul>
    </Section>
  );
}

function Benefits() {
  return (
    <Section>
      <SectionHeading
        eyebrow="Why it works"
        title="Built for business owners, not ad agencies."
        subtitle="You don't need a media buyer or a six-figure budget. You need your ad in front of the right people, on a screen they actually pay attention to."
      />
      <ul className="mt-14 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {benefits.map((b) => (
          <li key={b.title}>
            <Card className="h-full transition-colors hover:border-border-bright">
              <span className="flex size-10 items-center justify-center rounded-xl border border-accent/25 bg-accent-glow text-accent-soft">
                {b.icon}
              </span>
              <h3 className="mt-5 font-display text-lg font-semibold">{b.title}</h3>
              <p className="mt-2 text-[15px] leading-relaxed text-text-dim">{b.body}</p>
            </Card>
          </li>
        ))}
      </ul>
      <div className="mt-10 text-center">
        <Link
          href="/why-you-should"
          className="inline-flex items-center gap-1.5 text-sm font-medium text-accent-soft transition-colors hover:text-text"
        >
          See why it works for local businesses {icons.arrow}
        </Link>
      </div>
    </Section>
  );
}

function WhoItsFor() {
  return (
    <Section className="pt-0 sm:pt-0">
      <SectionHeading
        eyebrow="Who it's for"
        title="Local businesses that want to be the name people know."
        subtitle="If your customers live nearby and trust matters before they buy, streaming TV is worth a look."
      />
      <div className="reveal mt-14">
        <IndustryGrid />
      </div>
      <IndustryGridFooter />
    </Section>
  );
}

function HowItWorks() {
  return (
    <Section className="border-y border-border bg-surface/40">
      <SectionHeading
        eyebrow="How it works"
        title="Three steps. Then you're on TV."
        subtitle="Tell us who your customers are and where they live. We handle the targeting and placement. You run your business."
      />
      <HowItWorksStepper steps={steps} className="mx-auto mt-14 max-w-4xl" />
      <div className="mt-10 text-center">
        <Link
          href="/how-it-works"
          className="inline-flex items-center gap-1.5 text-sm font-medium text-accent-soft transition-colors hover:text-text"
        >
          See the full process {icons.arrow}
        </Link>
      </div>
    </Section>
  );
}

function Pricing() {
  return (
    <Section id="pricing">
      <SectionHeading
        eyebrow="Pricing"
        title="Pick your monthly reach."
        subtitle="Every plan runs your :30 commercial in the ad breaks of the sports, news and shows people stream in your area. An impression is one showing of your ad on a screen."
      />
      <PricingCalculator />
      <p className="mt-10 text-center text-sm text-text-dim">
        All plans billed monthly. No long-term contract. Cancel anytime. We ask for{" "}
        <span className="whitespace-nowrap">30 days&apos;</span> notice.
      </p>
    </Section>
  );
}
