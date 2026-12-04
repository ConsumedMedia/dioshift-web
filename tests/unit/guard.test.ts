import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { describe, expect, it } from "vitest";

/*
 * Source scans (plan 2.3): every portal page, portal Server Action and portal
 * Route Handler calls requirePortal or requireTeamAdmin, every admin page and
 * admin action calls requireAdmin, portal code never imports the unscoped
 * data modules, and new copy follows the copy rules.
 */

const ROOT = join(__dirname, "..", "..");

function walk(dir: string): string[] {
  let out: string[] = [];
  let entries: string[];
  try {
    entries = readdirSync(dir);
  } catch {
    return out;
  }
  for (const name of entries) {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) out = out.concat(walk(full));
    else out.push(full);
  }
  return out;
}

const rel = (file: string) => relative(ROOT, file).split(sep).join("/");
const read = (file: string) => readFileSync(file, "utf8");

const portalFiles = walk(join(ROOT, "app", "portal"));
const portalPages = portalFiles.filter((f) => /[\\/]page\.tsx$/.test(f));
const portalActions = walk(join(ROOT, "app", "portal", "_actions")).filter((f) => f.endsWith(".ts"));
const portalRoutes = walk(join(ROOT, "app", "api", "portal")).filter((f) => /[\\/]route\.ts$/.test(f));

const adminPages = walk(join(ROOT, "app", "admin")).filter((f) => /[\\/]page\.tsx$/.test(f));
const adminActions = walk(join(ROOT, "app", "admin", "_actions")).filter((f) => f.endsWith(".ts"));
const adminRoutes = walk(join(ROOT, "app", "api", "admin")).filter((f) => /[\\/]route\.ts$/.test(f));

/** Exported async functions in a "use server" file, with their bodies. */
function exportedFunctions(source: string): { name: string; body: string }[] {
  const re = /export async function (\w+)\s*\(/g;
  const starts = [...source.matchAll(re)];
  return starts.map((m, i) => ({
    name: m[1],
    body: source.slice(m.index, i + 1 < starts.length ? starts[i + 1].index : undefined),
  }));
}

describe("guard: every entry point checks access", () => {
  it("finds the portal and admin files", () => {
    expect(portalPages.length).toBeGreaterThanOrEqual(4);
    expect(portalActions.length).toBeGreaterThanOrEqual(1);
    expect(adminPages.length).toBeGreaterThanOrEqual(5);
  });

  it.each(portalPages.map((f) => [rel(f), f]))("%s calls requirePortal or requireTeamAdmin", (_name, file) => {
    expect(read(file)).toMatch(/\b(requirePortal|requireTeamAdmin)\(\)/);
  });

  it.each(portalRoutes.map((f) => [rel(f), f]))("%s calls requirePortal or requireTeamAdmin", (_name, file) => {
    expect(read(file)).toMatch(/\b(requirePortal|requireTeamAdmin)\(\)/);
  });

  it.each(portalActions.map((f) => [rel(f), f]))("every action in %s calls requirePortal or requireTeamAdmin first", (_name, file) => {
    const fns = exportedFunctions(read(file));
    expect(fns.length).toBeGreaterThan(0);
    for (const fn of fns) expect(fn.body, fn.name).toMatch(/await (requirePortal|requireTeamAdmin)\(\)/);
  });

  it.each(adminPages.map((f) => [rel(f), f]))("%s calls requireAdmin", (_name, file) => {
    expect(read(file)).toMatch(/\brequireAdmin\(\)/);
  });

  it.each(adminRoutes.map((f) => [rel(f), f]))("%s calls requireAdmin", (_name, file) => {
    expect(read(file)).toMatch(/\brequireAdmin\(\)/);
  });

  it.each(adminActions.map((f) => [rel(f), f]))("every action in %s checks for an admin", (_name, file) => {
    for (const fn of exportedFunctions(read(file))) expect(fn.body, fn.name).toMatch(/(requireAdmin|adminActor)\(\)/);
  });

  it("portal team actions take the team from the session, never the form", () => {
    const source = read(join(ROOT, "app", "portal", "_actions", "team.ts"));
    expect(source).not.toMatch(/formFields\(formData, \[[^\]]*"teamId"/);
  });
});

describe("guard: portal code never reads unscoped data", () => {
  const files = [...portalFiles, ...walk(join(ROOT, "components", "portal"))].filter((f) => /\.tsx?$/.test(f));
  it.each(files.map((f) => [rel(f), f]))("%s", (_name, file) => {
    const source = read(file);
    expect(source).not.toMatch(/from "@\/lib\/supabase-admin"/);
    expect(source).not.toMatch(/from "@\/lib\/admin\/data"/);
    expect(source).not.toMatch(/from "@\/lib\/teams\/data"/);
  });

  it("the lint rule is in eslint.config.mjs", () => {
    const config = read(join(ROOT, "eslint.config.mjs"));
    expect(config).toContain('files: ["app/portal/**", "components/portal/**"]');
    expect(config).toContain("no-restricted-imports");
    expect(config).toContain('"@/lib/supabase-admin"');
    expect(config).toContain('"@/lib/admin/data"');
  });
});

describe("copy rules in the stage 1 and 2 files", () => {
  const BANNED = /—|\bunlock|\belevate|\bseamless|\bleverage|game-changer|\bempower/i;
  const files = [
    ...portalFiles,
    ...walk(join(ROOT, "app", "login")),
    ...walk(join(ROOT, "app", "admin", "(panel)", "teams")),
    ...walk(join(ROOT, "components", "teams")),
    ...walk(join(ROOT, "components", "auth")),
    ...walk(join(ROOT, "components", "panel")),
    ...walk(join(ROOT, "lib", "teams")),
    ...walk(join(ROOT, "lib", "auth")),
    join(ROOT, "lib", "emails", "teams.ts"),
    join(ROOT, "app", "admin", "_actions", "teams.ts"),
    // Stage 2
    ...walk(join(ROOT, "app", "r")),
    ...walk(join(ROOT, "components", "portal")),
    join(ROOT, "components", "PartnerBar.tsx"),
    join(ROOT, "lib", "attribution.ts"),
    join(ROOT, "lib", "partner-names.ts"),
    join(ROOT, "lib", "payments.ts"),
    join(ROOT, "lib", "stripe-mode.ts"),
    join(ROOT, "lib", "rep-links.ts"),
    join(ROOT, "lib", "qr.ts"),
    join(ROOT, "lib", "signup-row.ts"),
    join(ROOT, "lib", "contact-save.ts"),
    join(ROOT, "lib", "emails", "reps.ts"),
    join(ROOT, "lib", "emails", "rep-notify.ts"),
    join(ROOT, "lib", "emails", "signup.ts"),
    join(ROOT, "lib", "admin", "sold-by.ts"),
    join(ROOT, "app", "admin", "(panel)", "clients", "[id]", "SoldByPanel.tsx"),
    join(ROOT, "app", "api", "signup", "route.ts"),
    join(ROOT, "app", "api", "contact", "route.ts"),
    join(ROOT, "app", "api", "stripe", "webhook", "route.ts"),
    join(ROOT, "supabase", "2026-12-04_teams_2_attribution.sql"),
  ].filter((f) => /\.(tsx?|sql)$/.test(f));

  it.each(files.map((f) => [rel(f), f]))("%s", (_name, file) => {
    expect(read(file)).not.toMatch(BANNED);
  });
});
