import Link from "next/link";
import { icons } from "@/components/icons";
import { IndustryTv, IndustryTvKeyframes } from "@/components/IndustryTv";
import { Card } from "@/components/ui/Card";
import { INDUSTRIES, industryPath } from "@/lib/industries";

/**
 * Every industry from lib/industries.ts as a tile. Published industries link
 * to their page. Unpublished ones show the name and description only.
 */
export function IndustryGrid({ headingLevel = "h3" }: { headingLevel?: "h2" | "h3" }) {
  const Heading = headingLevel;

  return (
    <ul className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
      <IndustryTvKeyframes />
      {INDUSTRIES.map((industry, i) => {
        const body = (
          <>
            <IndustryTv businessName={industry.businessName} index={i} />
            <Heading className="mt-5 font-display text-lg font-semibold">{industry.name}</Heading>
            <p className="mt-1.5 text-[15px] leading-relaxed text-text-dim">
              {industry.shortDescription}
            </p>
          </>
        );

        return (
          <li key={industry.slug}>
            {industry.published ? (
              <Link
                href={industryPath(industry.slug)}
                className="group block h-full rounded-2xl focus-visible:rounded-2xl"
              >
                <Card className="flex h-full flex-col transition-colors group-hover:border-border-bright">
                  {body}
                  <span className="mt-auto inline-flex items-center gap-1.5 pt-5 text-sm font-medium text-accent-soft transition-colors group-hover:text-text">
                    See how it works {icons.arrow}
                  </span>
                </Card>
              </Link>
            ) : (
              <Card className="h-full">{body}</Card>
            )}
          </li>
        );
      })}
    </ul>
  );
}

/** The line under the grid, pointing everyone else to the contact page. */
export function IndustryGridFooter() {
  return (
    <p className="mt-10 text-center text-[15px] text-text-dim">
      Don&apos;t see your industry? Streaming TV works for most local businesses.{" "}
      <Link
        href="/contact"
        className="inline-flex items-center gap-1.5 font-medium whitespace-nowrap text-accent-soft transition-colors hover:text-text"
      >
        Tell us about yours {icons.arrow}
      </Link>
    </p>
  );
}
