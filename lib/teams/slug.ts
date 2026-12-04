/*
 * Rep link slugs (dioshift.com/r/{slug}). Section 4.1 of the plan:
 * lowercase letters, digits and single hyphens, 3 to 40 characters, starting
 * and ending with a letter or digit. Generated once from the display name and
 * never changed when the name changes. Global across teams.
 */

export const SLUG_MIN = 3;
export const SLUG_MAX = 40;

/** Same rule as the reseller_members_slug_check constraint, plus "no double hyphens". */
const SLUG_PATTERN = /^[a-z0-9](?:[a-z0-9-]{1,38}[a-z0-9])$/;

export const RESERVED_SLUGS: ReadonlySet<string> = new Set([
  "admin",
  "portal",
  "login",
  "signup",
  "api",
  "team",
  "dioshift",
  "house",
  "test",
]);

export function isValidSlug(slug: string): boolean {
  return SLUG_PATTERN.test(slug) && !slug.includes("--") && !RESERVED_SLUGS.has(slug);
}

/**
 * The base slug for a display name: "Mike O'Brien" -> "mike-obrien",
 * "José Núñez" -> "jose-nunez". Too short or reserved bases get "-rep"
 * added so the result is always usable. Never empty.
 */
export function slugBase(displayName: string): string {
  let base = displayName
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "") // accents
    .toLowerCase()
    .replace(/['’]/g, "") // apostrophes join words: o'brien -> obrien
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");

  // Leave room for a "-99" style suffix.
  base = base.slice(0, SLUG_MAX - 4).replace(/-+$/g, "");
  if (base.length < SLUG_MIN || RESERVED_SLUGS.has(base)) base = base ? `${base}-rep` : "rep";
  if (base.length < SLUG_MIN) base = "rep";
  return base;
}

/**
 * The first free slug for a name: the base, then base-2, base-3, ...
 * `isTaken` should cover current slugs and retired ones (slug history).
 */
export async function generateSlug(displayName: string, isTaken: (slug: string) => Promise<boolean>): Promise<string> {
  const base = slugBase(displayName);
  for (let n = 1; n < 1000; n++) {
    const candidate = n === 1 ? base : `${base}-${n}`;
    if (isValidSlug(candidate) && !(await isTaken(candidate))) return candidate;
  }
  throw new Error(`Could not find a free slug for "${displayName}".`);
}
