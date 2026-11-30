/**
 * Single source of truth for every industry statistic on the site.
 *
 * Use these exactly as written. Don't round them, restate them differently or
 * add numbers that aren't here. Every place a stat appears also shows its
 * source line, built from sourceName, sourceDate and sourceUrl.
 *
 * KEEP CURRENT: update these when new reports come out (Nielsen publishes
 * The Gauge monthly and the Ad Supported Gauge quarterly). Change the value,
 * the date and the link together.
 */

export type Stat = {
  /** The figure as shown on the page, e.g. "49.6%". */
  value: string;
  /** What the figure means, written to follow the value. */
  label: string;
  sourceName: string;
  /** Short date for the source line, e.g. "Aug 2026". */
  sourceDate: string;
  sourceUrl: string;
};

/** One part of a stat that has several figures (a split or a pair). */
export type StatPart = {
  label: string;
  /** Numeric value, for charts. */
  value: number;
  /** The figure as shown, e.g. "48.6%". */
  display: string;
};

export const streamingShareLatest: Stat = {
  value: "49.6%",
  label: "of all US TV viewing time is streaming",
  sourceName: "Nielsen, The Gauge",
  sourceDate: "Aug 2026",
  sourceUrl:
    "https://www.nielsen.com/news-center/2026/tv-viewing-cools-off-in-nielsens-august-gauge-reports-as-sports-take-a-breather-and-school-resumes/",
};

export const viewingSplitMay2026: Stat & { parts: StatPart[] } = {
  value: "Streaming 48.6%, cable 20.4%, broadcast 19.2%",
  label: "of US TV viewing",
  sourceName: "Nielsen, The Gauge (via MediaPost)",
  sourceDate: "May 2026",
  sourceUrl: "https://www.mediapost.com/publications/article/416872/",
  parts: [
    { label: "Streaming", value: 48.6, display: "48.6%" },
    { label: "Cable", value: 20.4, display: "20.4%" },
    { label: "Broadcast", value: 19.2, display: "19.2%" },
  ],
};

export const adSupportedShare: Stat & { adSupported: StatPart; streamingOfAdSupported: StatPart } = {
  value: "nearly 73%",
  label: "of all TV viewing is ad-supported, and streaming is 46.6% of that ad-supported viewing",
  sourceName: "Nielsen, Ad Supported Gauge",
  sourceDate: "Q1 2026",
  sourceUrl: "https://www.nielsen.com/news-center/2026/nielsens-q1-2026-ad-supported-gauge/",
  adSupported: { label: "Ad-supported share of all TV viewing", value: 73, display: "nearly 73%" },
  streamingOfAdSupported: {
    label: "Streaming share of ad-supported viewing",
    value: 46.6,
    display: "46.6%",
  },
};

export const adSupportedViewers: Stat = {
  value: "209.4 million",
  label: "US viewers use ad-supported streaming",
  sourceName: "Video Advertising Bureau (via PPC Land)",
  sourceDate: "Jun 2026",
  sourceUrl: "https://ppc.land/ctvs-98-completion-rate-is-automatic-not-earned-lake-warns-buyers/",
};

export const cordCutters: Stat = {
  value: "80.7 million",
  label: "US households estimated to have no traditional pay TV in 2026",
  sourceName: "eMarketer estimate (via Adwave)",
  sourceDate: "2026",
  sourceUrl: "https://adwave.com/resources/cord-cutting-statistics-q2-2026",
};

/** Every stat, in the order they appear in a page's Sources list. */
export const ALL_STATS: Stat[] = [
  streamingShareLatest,
  viewingSplitMay2026,
  adSupportedShare,
  adSupportedViewers,
  cordCutters,
];

/** "Nielsen, The Gauge, Aug 2026" */
export function sourceCitation(stat: Stat): string {
  return `${stat.sourceName}, ${stat.sourceDate}`;
}
