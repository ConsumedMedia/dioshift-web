/**
 * Targeting options Dioshift offers. The single source for every page, the
 * FAQ, llms.txt and the signup form's interest suggestions.
 *
 * IMPORTANT: flip `available` to true only after confirming with our ad
 * partner that the option can actually be delivered. Groups with
 * `available: false` are never rendered anywhere on the site.
 *
 * Copy rules: plain English, no em dashes, no promises beyond what's listed
 * here as available.
 */
import type { BusinessCategory } from "@/lib/signup-schema";

export type TargetingIcon = "location" | "people" | "interests" | "household" | "shopping";

export type TargetingOption = {
  label: string;
  /** Optional short detail, shown where there's room. */
  detail?: string;
};

export type TargetingGroupId =
  | "location"
  | "demographics"
  | "interests"
  | "households"
  | "in-market";

export type TargetingGroup = {
  id: TargetingGroupId;
  label: string;
  /** One line, plain English. */
  description: string;
  icon: TargetingIcon;
  /** Only `true` groups are shown. Confirm with our ad partner before flipping. */
  available: boolean;
  options: TargetingOption[];
};

export const TARGETING_GROUPS: readonly TargetingGroup[] = [
  {
    id: "location",
    label: "Location",
    description: "Where your customers live, down to the ZIP codes you serve.",
    icon: "location",
    available: true,
    options: [
      { label: "ZIP codes", detail: "The exact neighborhoods you serve" },
      { label: "Cities", detail: "A whole town, like Westerville or Grove City" },
      { label: "Counties", detail: "Good for businesses that cover a wide area" },
      { label: "A radius around your business", detail: "A set distance around your shop, office or store" },
    ],
  },
  {
    id: "demographics",
    label: "Demographics",
    description: "Who your customers are, by age, gender and household income.",
    icon: "people",
    available: true,
    options: [
      { label: "Age range", detail: "The ages of the people who actually buy from you" },
      { label: "Gender", detail: "Everyone, or lean toward men or women" },
      { label: "Household income", detail: "Households at or above an income level" },
    ],
  },
  {
    id: "interests",
    label: "Interests and lifestyle",
    description: "What people are into, so your ad reaches people likely to care.",
    icon: "interests",
    available: true,
    options: [
      { label: "Home improvement" },
      { label: "Cars and trucks" },
      { label: "Dining out" },
      { label: "Fitness" },
      { label: "Beauty and wellness" },
      { label: "Outdoor recreation" },
      { label: "Sports" },
      { label: "Travel" },
      { label: "Pets" },
      { label: "Family activities" },
    ],
  },
  {
    id: "households",
    label: "Households and life stage",
    description: "Households at a certain point in life.",
    icon: "household",
    available: false,
    options: [{ label: "Homeowners" }, { label: "New movers" }, { label: "Parents" }],
  },
  {
    id: "in-market",
    label: "In-market shoppers",
    description: "People actively shopping for something, like a vehicle or home services.",
    icon: "shopping",
    available: false,
    options: [{ label: "Vehicle shoppers" }, { label: "Home services shoppers" }],
  },
];

/** The groups we can actually deliver today. Render only these. */
export const AVAILABLE_TARGETING: readonly TargetingGroup[] = TARGETING_GROUPS.filter(
  (g) => g.available,
);

/** An available group by id, or undefined if it isn't available. */
export function getTargetingGroup(id: TargetingGroupId): TargetingGroup | undefined {
  return AVAILABLE_TARGETING.find((g) => g.id === id);
}

/** Interest examples, e.g. for the FAQ. Empty if interests aren't available. */
export const INTEREST_EXAMPLES: readonly string[] =
  getTargetingGroup("interests")?.options.map((o) => o.label) ?? [];

/** Joins a list as "a, b, c and d" (or "or d"). */
export function listToText(items: readonly string[], joiner = "and"): string {
  if (items.length <= 1) return items.join("");
  return `${items.slice(0, -1).join(", ")} ${joiner} ${items[items.length - 1]}`;
}

/**
 * One sentence fragment per available group, e.g.
 * { label: "Location", text: "ZIP codes, cities, counties or a radius around your business" }.
 */
export function targetingGroupSummaries(): { label: string; text: string }[] {
  return AVAILABLE_TARGETING.map((g) => ({
    label: g.label,
    text: listToText(
      g.options.map((o, i) => (i === 0 ? o.label : o.label.toLowerCase())),
      g.id === "location" ? "or" : "and",
    ),
  }));
}

/**
 * Interest suggestions for each business category on the signup form. Shown
 * as chips in step 3, and saved into the same free-text interests field.
 */
export const SUGGESTED_INTERESTS: Record<BusinessCategory, readonly string[]> = {
  Automotive: ["Cars and trucks", "Motorsports", "Outdoor recreation", "Auto care", "Sports"],
  "Home Services": ["Home improvement", "DIY", "Gardening", "Real estate", "Outdoor living"],
  "Restaurant / Food": ["Dining out", "Food and cooking", "Local events", "Sports", "Family activities"],
  "Healthcare / Medical": ["Health and wellness", "Fitness", "Healthy eating", "Family activities"],
  Legal: ["Personal finance", "Real estate", "Small business", "News", "Family activities"],
  "Real Estate": ["Real estate", "Home improvement", "Home decor", "Personal finance", "Family activities"],
  Retail: ["Fashion", "Home decor", "Gifts and crafts", "Local events", "Family activities"],
  "Fitness / Wellness": ["Fitness", "Health and wellness", "Sports", "Outdoor recreation", "Healthy eating"],
  "Financial Services": ["Personal finance", "Investing", "Retirement planning", "Real estate", "Small business"],
  "Beauty / Spa": ["Beauty and wellness", "Fitness", "Fashion", "Health and wellness"],
  "Entertainment / Events": ["Local events", "Live music", "Sports", "Dining out", "Family activities"],
  "Professional Services": ["Small business", "Personal finance", "Real estate", "News", "Technology"],
  Other: ["Home improvement", "Dining out", "Family activities", "Sports", "Outdoor recreation"],
};

/** Suggestions for a category, falling back to the general list. */
export function suggestedInterests(category: string): readonly string[] {
  return SUGGESTED_INTERESTS[category as BusinessCategory] ?? SUGGESTED_INTERESTS.Other;
}

/** Splits the interests text field into trimmed, non-empty items. */
export function parseInterests(text: string): string[] {
  return text
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
}

/**
 * Adds or removes one interest from the comma-separated text field. Matching
 * ignores case, so a typed "home improvement" counts as the chip.
 */
export function toggleInterest(text: string, interest: string): string {
  const items = parseInterests(text);
  const key = interest.toLowerCase();
  const has = items.some((i) => i.toLowerCase() === key);
  const next = has ? items.filter((i) => i.toLowerCase() !== key) : [...items, interest];
  return next.join(", ");
}

/** True when the interests text already includes this interest. */
export function hasInterest(text: string, interest: string): boolean {
  const key = interest.toLowerCase();
  return parseInterests(text).some((i) => i.toLowerCase() === key);
}

/** Interests the default AudienceTargeting examples rotate through, each with an age range that fits. */
const AUDIENCE_EXAMPLES: readonly { interest: string; ages: string }[] = [
  { interest: "Home improvement", ages: "Ages 35 to 64" },
  { interest: "Dining out", ages: "Ages 25 to 54" },
  { interest: "Fitness", ages: "Ages 25 to 44" },
];

/**
 * The default AudienceTargeting examples, one chip set per loop: where, then
 * who. Built from the available interests, so an interest that's switched
 * off never shows.
 */
export const DEFAULT_AUDIENCE_CHIP_SETS: readonly (readonly string[])[] = AUDIENCE_EXAMPLES.filter((e) =>
  INTEREST_EXAMPLES.includes(e.interest),
).map((e) => ["In your service area", e.ages, `Interested in ${e.interest.toLowerCase()}`]);

/** The first default example, for spots that show a single set. */
export const DEFAULT_AUDIENCE_CHIPS: readonly string[] = DEFAULT_AUDIENCE_CHIP_SETS[0] ?? [
  "In your service area",
  "Ages 35 to 64",
];
