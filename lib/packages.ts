/**
 * Single source of truth for Dioshift pricing.
 * Every package is priced at the same CPM (cost per 1,000 impressions),
 * so changing CPM here updates every price on the site.
 */
export const CPM = 25;

export type PackageId = "75k" | "100k" | "150k" | "200k" | "250k" | "300k";

export interface Package {
  id: PackageId;
  impressions: number;
  monthlyPrice: number;
  label: string;
  popular?: boolean;
}

const priceFor = (impressions: number) => (impressions / 1000) * CPM;

const definePackage = (pkg: Omit<Package, "monthlyPrice">): Package => ({
  ...pkg,
  monthlyPrice: priceFor(pkg.impressions),
});

export const PACKAGES: Package[] = [
  definePackage({ id: "75k", impressions: 75_000, label: "Starter" }),
  definePackage({ id: "100k", impressions: 100_000, label: "Local" }),
  definePackage({ id: "150k", impressions: 150_000, label: "Growth", popular: true }),
  definePackage({ id: "200k", impressions: 200_000, label: "Expanded" }),
  definePackage({ id: "250k", impressions: 250_000, label: "Regional" }),
  definePackage({ id: "300k", impressions: 300_000, label: "Market Leader" }),
];

/** 150000 -> "150,000" */
export function formatImpressions(n: number): string {
  return new Intl.NumberFormat("en-US").format(n);
}

/** 3750 -> "$3,750" */
export function formatPrice(n: number): string {
  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
    minimumFractionDigits: 0,
    maximumFractionDigits: 2,
  }).format(n);
}

export function getPackageById(id: string | null | undefined): Package | undefined {
  if (!id) return undefined;
  return PACKAGES.find((p) => p.id === id);
}

/** A team's prices. Only "standard" (the packages above) exists today. */
export interface PriceBook {
  packages: Package[];
  /** Retail CPM in dollars. */
  cpm: number;
}

/**
 * The price book for a team, or for House (null). Signup, the rep link
 * builder and the link route all call this with the team, so per-team pricing
 * can be added later in one place. Commissions never read it: they use each
 * client's stored cpm_cents.
 */
export function getPriceBook(team: { price_book: string } | null | undefined): PriceBook {
  const name = team?.price_book ?? "standard";
  if (name !== "standard") throw new Error(`Unknown price book: ${name}`);
  return { packages: PACKAGES, cpm: CPM };
}

/** A package in a price book, by id. */
export function findPackage(book: PriceBook, id: string | null | undefined): Package | undefined {
  if (!id) return undefined;
  return book.packages.find((p) => p.id === id);
}

/** The package flagged "Most Popular" (falls back to the first package). */
export const POPULAR_PACKAGE: Package = PACKAGES.find((p) => p.popular) ?? PACKAGES[0];

/** Smallest and largest packages, by impressions. */
export function getPackageRange(): { min: Package; max: Package } {
  const sorted = [...PACKAGES].sort((a, b) => a.impressions - b.impressions);
  return { min: sorted[0], max: sorted[sorted.length - 1] };
}
