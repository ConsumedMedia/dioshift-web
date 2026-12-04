import type { Metadata } from "next";
import type { ReactNode } from "react";
import { CtaBanner } from "@/components/CtaBanner";
import { FaqAccordion } from "@/components/FaqAccordion";
import { ComparisonGrid } from "@/components/home/ComparisonTable";
import { TrustBadges } from "@/components/home/FinalCta";
import { PricingCalculator } from "@/components/home/PricingCalculator";
import { Icon, icons } from "@/components/icons";
import { JsonLd } from "@/components/JsonLd";
import { PageHero } from "@/components/PageHero";
import { Button } from "@/components/ui/Button";
import { Card } from "@/components/ui/Card";
import { Section } from "@/components/ui/Section";
import { SectionHeading } from "@/components/ui/SectionHeading";
import { WhoAndWhere } from "@/components/visuals/WhoAndWhere";
import { CountUp } from "@/components/why/CountUp";
import { ScreenComparison } from "@/components/why/ScreenComparison";
import { SourceLine } from "@/components/why/SourceLine";
import { ViewingSplitChart } from "@/components/why/ViewingSplitChart";
import type { FaqGroup } from "@/lib/faq";
import { STARTING_PRICE, pageMetadata } from "@/lib/metadata";
import { siteConfig } from "@/lib/site-config";
import {
  ALL_STATS,
  adSupportedShare,
  adSupportedViewers,
  cordCutters,
  sourceCitation,
  streamingShareLatest,
  type Stat,
} from "@/lib/stats";
import { webPageJsonLd } from "@/lib/structured-data";

const PATH = "/why-you-should";
const NAV_LABEL = "Why You Should";
const TITLE = "Why Streaming TV Advertising Works";
const DESCRIPTION =
  "Your customers moved from cable to streaming. See why streaming TV ads work for local businesses and why owners choose Dioshift: clear prices, no contract.";

export const metadata: Metadata = pageMetadata({ title: TITLE, description: DESCRIPTION, path: PATH });

/* ---------- Icons (our own, 24px stroke, matching components/icons) ---------- */

const reasonIcons = {
  attention: (
    <Icon>
      <rect x="2.5" y="4" width="19" height="13" rx="2" />
      <path d="M8 21h8M12 17v4" />
      <path d="m10.5 8 4 2.5-4 2.5V8Z" />
    </Icon>
  ),
  area: (
    <Icon>
      <circle cx="12" cy="12" r="8.5" />
      <circle cx="12" cy="12" r="4.5" />
      <circle cx="12" cy="12" r="1" />
      <path d="M12 1.5v3M12 19.5v3M1.5 12h3M19.5 12h3" />
    </Icon>
  ),
  credibility: (
    <Icon>
      <circle cx="12" cy="9" r="5.5" />
      <path d="m9 13.8-1.5 7.2 4.5-2.4 4.5 2.4-1.5-7.2" />
      <path d="m10 9 1.4 1.4L14.2 7.6" />
    </Icon>
  ),
  budget: (
    <Icon>
      <path d="M4 6h10M18 6h2M4 12h4M12 12h8M4 18h12M20 18h0" />
      <circle cx="16" cy="6" r="2" />
      <circle cx="10" cy="12" r="2" />
      <circle cx="18" cy="18" r="2" />
    </Icon>
  ),
  recognition: (
    <Icon>
      <path d="M20 11a8 8 0 0 0-14.6-4.5M4 13a8 8 0 0 0 14.6 4.5" />
      <path d="M5 3v3.8h3.8M19 21v-3.8h-3.8" />
    </Icon>
  ),
  search: (
    <Icon>
      <circle cx="10.5" cy="10.5" r="6.5" />
      <path d="m15.5 15.5 5 5" />
      <path d="M8 11.5 10.5 9l2.5 2.5" />
    </Icon>
  ),
  film: (
    <Icon>
      <rect x="3" y="5" width="18" height="14" rx="2" />
      <path d="M7 5v14M17 5v14M3 9.5h4M3 14.5h4M17 9.5h4M17 14.5h4" />
    </Icon>
  ),
};

/* ---------- Content ---------- */

const audienceStats: Stat[] = [streamingShareLatest, adSupportedViewers, cordCutters];

const reasons: { icon: ReactNode; title: string; body: string; extra?: ReactNode; className?: string }[] = [
  {
    icon: reasonIcons.area,
    title: "Your area and your audience",
    body: "Choose who sees your ad by age, household income and interests, then where by ZIP code, city, county or radius. You reach the people likely to become customers, in the places you serve, instead of paying for a whole market.",
    extra: <WhoAndWhere className="mt-8" />,
    className: "sm:col-span-2 lg:row-span-2",
  },
  {
    icon: reasonIcons.attention,
    title: "Full attention",
    body: "Your commercial fills the screen during shows people chose to watch. Most streaming ads can't be skipped, so people see the whole spot.",
  },
  {
    icon: reasonIcons.credibility,
    title: "TV credibility",
    body: "Being on TV still tells people you're a real, established business. That first impression carries over when they call.",
  },
  {
    icon: reasonIcons.budget,
    title: "A budget you control",
    body: "Monthly plans, no contract, and every price is on the page. You decide what to spend, and you're never locked in.",
  },
  {
    icon: reasonIcons.recognition,
    title: "Recognition that builds",
    body: "Showing up every month makes your name familiar. When someone finally needs what you sell, you're the business they already know.",
  },
  {
    icon: reasonIcons.search,
    title: "Your other marketing works harder",
    body: "A TV spot gives people a reason to look you up. It's common for a business on TV to see more visits to its website and Google listing.",
    className: "sm:col-span-2 lg:col-span-1",
  },
];

const channels: { name: string; greatAt: string; limits: string; together: string }[] = [
  {
    name: "Broadcast and cable TV",
    greatAt: "Huge reach and big live events. Everyone in the market can see you.",
    limits:
      "Airtime is usually sold by market, so a local business pays to reach people far outside its area. And many households no longer have cable at all.",
    together:
      "Streaming reaches the households in your area that dropped cable, during the same networks and games they used to watch on it.",
  },
  {
    name: "Social media ads",
    greatAt: "Low cost to start, detailed targeting, and quick tests of new offers.",
    limits:
      "A small screen, a fast scroll, and a lot of competition for a second or two of attention.",
    together:
      "Streaming makes the first impression on the big screen. Social keeps you in view between TV spots.",
  },
  {
    name: "Search ads",
    greatAt: "Catching people at the moment they're looking for what you sell.",
    limits:
      "They only work once someone is already searching, and your competitors show up right next to you.",
    together:
      "Streaming gets your name known before the search, so it's a name people recognize when it comes up.",
  },
  {
    name: "Radio",
    greatAt: "Reaching people on the drive, with lots of repetition at a fair price.",
    limits: "No pictures. People can't see your work, your team or your storefront.",
    together: "Streaming adds the picture. Same local audience, and now they can see you.",
  },
  {
    name: "Billboards",
    greatAt: "Constant presence on a busy route. Good for directions and name recognition.",
    limits: "A few words, read at speed, and only by people who drive past that spot.",
    together: "Streaming tells the full story in :30, inside the home, across your whole service area.",
  },
];

const whyDioshift: { icon: ReactNode; title: string; body: string }[] = [
  {
    icon: icons.tag,
    title: "Prices on the page",
    body: "Every plan and price is right here. No rate cards, and no sales pitch just to find out what it costs.",
  },
  {
    icon: icons.badge,
    title: "Impressions guaranteed",
    body: "Your plan's full impression count, every paid month, in writing. If delivery falls behind, we make it up.",
  },
  {
    icon: icons.hand,
    title: "We run it for you",
    body: "No dashboards to learn and no bidding. We set up the targeting, place your ad and keep it running.",
  },
  {
    icon: icons.openLock,
    title: "No contract, no surprises",
    body: "Month to month. Your campaign only runs on months you've paid for, so there's never a bill you didn't expect.",
  },
  {
    icon: icons.pin,
    title: "A local team",
    body: `We're based in ${siteConfig.address.addressLocality}, Ohio. You get a real person who knows your campaign, not a ticket queue.`,
  },
  {
    icon: reasonIcons.film,
    title: "Help with your commercial",
    body: "Don't have one? We can make one with you. Production is quoted separately, so you know the cost before you commit.",
  },
];

const doubts: FaqGroup = {
  id: "why-doubts",
  title: "Common doubts",
  items: [
    {
      id: "why-too-expensive",
      question: "I thought TV was too expensive for a business my size.",
      answer: `That used to be true. Our plans start at ${STARTING_PRICE} a month, with no setup fee and no contract. Every plan is priced at the same rate, so a smaller budget gets the same deal per impression as a bigger one.`,
      links: [{ href: "/pricing", label: "See every plan" }],
    },
    {
      id: "why-do-customers-stream",
      question: "Do my customers even stream?",
      answer: `Almost certainly. Streaming is ${streamingShareLatest.value} of all US TV viewing time, and ${adSupportedViewers.value} people in the US watch ad-supported streaming. Your customers don't have to do anything different for your ad to reach them.`,
      extra: (
        <div className="space-y-1">
          <SourceLine stat={streamingShareLatest} />
          <SourceLine stat={adSupportedViewers} />
        </div>
      ),
    },
    {
      id: "why-no-commercial",
      question: "I don't have a commercial.",
      answer:
        "That's fine. We can make one with you, and production is quoted separately so you know the cost first. If you already have a spot, we need a :30 video in 1080p. MP4 is recommended.",
      links: [{ href: "/contact", label: "Ask about making a commercial" }],
    },
    {
      id: "why-what-if-it-doesnt-work",
      question: "What if it doesn't work for me?",
      answer:
        "Then you can stop. There's no contract, and you can cancel anytime. We ask for 30 days' notice. To be straight with you: we guarantee your impressions, not your sales. What we will do is help you make the spot and the targeting as strong as they can be, so every impression has its best shot.",
      links: [{ href: "/terms#canceling-your-plan", label: "Read the cancellation terms" }],
    },
  ],
};

/* ---------- Page ---------- */

export default function WhyYouShouldPage() {
  return (
    <>
      <JsonLd data={webPageJsonLd({ name: TITLE, description: DESCRIPTION, path: PATH })} />

      <PageHero
        breadcrumbs={[{ name: NAV_LABEL, path: PATH }]}
        eyebrow="Why you should"
        title="Your customers stopped watching cable. They didn't stop watching TV."
        subtitle="Local households still sit down in front of the TV every night. They still watch the same networks, games and news, just streamed now. Dioshift puts your business in those commercial breaks, on the biggest screen in their house."
      >
        <div className="mt-9 flex flex-col justify-center gap-3 sm:flex-row">
          <Button href="/signup" size="lg">
            Get Started
          </Button>
          <Button href="/pricing" variant="secondary" size="lg">
            See Pricing
          </Button>
        </div>
      </PageHero>

      <AudienceMoved />
      <BigScreen />
      <Reasons />
      <OtherOptions />
      <WhyDioshift />
      <BudgetBuys />

      <Section className="pt-0 sm:pt-0" containerClassName="max-w-3xl">
        <SectionHeading
          eyebrow="Common doubts"
          title="Fair questions. Straight answers."
          subtitle="The things business owners ask us most before they try streaming TV."
        />
        <div className="mt-12">
          <FaqAccordion groups={[doubts]} showGroupTitles={false} />
        </div>
      </Section>

      <CtaBanner
        title="Put your business on the TV in their living room."
        subtitle="Pick a plan, send your spot or ask us to make one, and we'll handle the rest."
        footer={<TrustBadges />}
      >
        <Button href="/signup" size="lg">
          Get Started
        </Button>
        <Button href="/contact" variant="secondary" size="lg">
          Talk to Us
        </Button>
      </CtaBanner>

      <Sources />
    </>
  );
}

/* ---------- Sections ---------- */

function AudienceMoved() {
  return (
    <Section className="border-t border-border">
      <SectionHeading
        eyebrow="The audience moved"
        title="The audience didn't leave. It moved to streaming."
        subtitle="The same people, on the same couch, in front of the same TV. What changed is how the show gets there."
      />

      <ul className="mt-14 grid gap-4 md:grid-cols-3">
        {audienceStats.map((stat) => (
          <li key={stat.sourceUrl}>
            <Card className="flex h-full flex-col">
              <p className="font-display text-4xl font-extrabold tracking-tight text-text sm:text-5xl md:text-4xl lg:text-5xl">
                <CountUp value={stat.value} />
              </p>
              <p className="mt-3 flex-1 leading-relaxed text-text-dim">{stat.label}</p>
              <SourceLine stat={stat} className="mt-5 border-t border-border pt-4" />
            </Card>
          </li>
        ))}
      </ul>

      <div className="mt-6 grid gap-6 lg:grid-cols-[1.15fr_1fr] lg:items-center lg:gap-12">
        <ViewingSplitChart />
        <div className="lg:py-4">
          <h3 className="font-display text-2xl font-bold tracking-tight text-balance sm:text-3xl">
            Streaming is now the biggest slice of TV.
          </h3>
          <p className="mt-4 text-base leading-relaxed text-text-dim sm:text-lg">
            Your customers didn&apos;t stop watching. They still watch the same networks, games and
            news. They just stream them now, on the same TV, in the same living room. And most of that viewing comes with ad breaks: ad-supported TV is{" "}
            {adSupportedShare.adSupported.display} of all TV viewing, and streaming makes up{" "}
            {adSupportedShare.streamingOfAdSupported.display} of it. That&apos;s where your
            commercial runs.
          </p>
          <SourceLine stat={adSupportedShare} className="mt-4" />
        </div>
      </div>
    </Section>
  );
}

function BigScreen() {
  return (
    <Section className="border-y border-border bg-surface/40">
      <SectionHeading
        eyebrow="Big screen vs. small screen"
        title="Same ad. Very different moment."
        subtitle="Where your ad plays changes how much of it people actually take in."
      />
      <ScreenComparison className="mt-14" />
    </Section>
  );
}

function Reasons() {
  return (
    <Section>
      <SectionHeading
        eyebrow="Six reasons it works"
        title="Why streaming TV fits a local business."
        subtitle="You don't need a big-market budget to get the things that made TV advertising work in the first place."
      />
      <ul className="mt-14 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {reasons.map((r) => (
          <li key={r.title} className={r.className}>
            <Card className="h-full transition-colors hover:border-border-bright">
              <span className="flex size-10 items-center justify-center rounded-xl border border-accent/25 bg-accent-glow text-accent-soft">
                {r.icon}
              </span>
              <h3 className="mt-5 font-display text-lg font-semibold">{r.title}</h3>
              <p className="mt-2 text-[15px] leading-relaxed text-text-dim">{r.body}</p>
              {r.extra}
            </Card>
          </li>
        ))}
      </ul>
    </Section>
  );
}

function OtherOptions() {
  return (
    <Section className="border-t border-border">
      <SectionHeading
        eyebrow="Your other options"
        title="How streaming TV fits with the rest of your marketing."
        subtitle="Every channel is good at something. Streaming TV doesn't replace the ones that work for you. It covers what they can't."
      />
      <ul className="mt-14 grid gap-4 md:grid-cols-2 lg:grid-cols-3">
        {channels.map((c) => (
          <li key={c.name}>
            <Card className="flex h-full flex-col">
              <h3 className="font-display text-lg font-semibold">{c.name}</h3>
              <dl className="mt-4 flex flex-1 flex-col gap-4 text-[15px] leading-relaxed">
                <div>
                  <dt className="text-xs font-semibold uppercase tracking-wider text-text-muted">
                    Great at
                  </dt>
                  <dd className="mt-1 text-text-dim">{c.greatAt}</dd>
                </div>
                <div>
                  <dt className="text-xs font-semibold uppercase tracking-wider text-text-muted">
                    Limits
                  </dt>
                  <dd className="mt-1 text-text-dim">{c.limits}</dd>
                </div>
                <div className="mt-auto rounded-xl border border-accent/25 bg-accent-glow/50 px-4 py-3">
                  <dt className="text-xs font-semibold uppercase tracking-wider text-accent-soft">
                    With streaming TV
                  </dt>
                  <dd className="mt-1 text-text">{c.together}</dd>
                </div>
              </dl>
            </Card>
          </li>
        ))}
        <li className="flex items-center md:col-span-2 lg:col-span-1">
          <p className="px-2 font-display text-xl leading-snug font-semibold tracking-tight text-balance text-text sm:text-2xl">
            Streaming TV is the best way to introduce your business to households in your area on
            the biggest screen in the house.
          </p>
        </li>
      </ul>
    </Section>
  );
}

function WhyDioshift() {
  return (
    <Section className="border-y border-border bg-surface/40">
      <SectionHeading
        eyebrow="Why Dioshift"
        title="You could buy streaming TV other ways. Here's why businesses choose us."
      />
      <ul className="mt-14 grid gap-x-10 gap-y-10 sm:grid-cols-2 lg:grid-cols-3">
        {whyDioshift.map((p) => (
          <li key={p.title} className="flex gap-4">
            <span className="flex size-10 shrink-0 items-center justify-center rounded-xl border border-accent/25 bg-accent-glow text-accent-soft">
              {p.icon}
            </span>
            <div>
              <h3 className="font-display text-lg font-semibold">{p.title}</h3>
              <p className="mt-1.5 text-[15px] leading-relaxed text-text-dim">{p.body}</p>
            </div>
          </li>
        ))}
      </ul>

      <h3 className="mt-20 text-center font-display text-2xl font-bold tracking-tight sm:text-3xl">
        How Dioshift compares.
      </h3>
      <p className="mx-auto mt-3 max-w-xl text-center text-text-dim">
        Here&apos;s how the usual ways onto TV stack up for a local business.
      </p>
      <ComparisonGrid />
    </Section>
  );
}

function BudgetBuys() {
  return (
    <Section>
      <SectionHeading
        eyebrow="What your budget buys"
        title="See exactly what you get each month."
        subtitle="Slide to a plan. An impression is one complete play of your commercial on one screen."
      />
      <PricingCalculator showDailyPlays />
    </Section>
  );
}

function Sources() {
  return (
    <section aria-labelledby="sources-heading" className="relative pb-20 sm:pb-24">
      <div className="mx-auto w-full max-w-6xl px-4 sm:px-6 lg:px-8">
        <div className="border-t border-border pt-8">
          <h2 id="sources-heading" className="text-xs font-semibold uppercase tracking-[0.18em] text-text-muted">
            Sources
          </h2>
          <ol className="mt-4 list-decimal space-y-2 pl-5 text-xs leading-relaxed text-text-muted marker:text-text-muted/60 sm:text-sm">
            {ALL_STATS.map((stat) => (
              <li key={stat.sourceUrl}>
                <a
                  href={stat.sourceUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="underline decoration-white/20 underline-offset-2 transition-colors hover:text-text-dim hover:decoration-white/40"
                >
                  {sourceCitation(stat)}
                  <span className="sr-only"> (opens in a new tab)</span>
                </a>
                : {stat.value} {stat.label}.
              </li>
            ))}
          </ol>
        </div>
      </div>
    </section>
  );
}
