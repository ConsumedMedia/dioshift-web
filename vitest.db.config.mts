import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { parseEnv } from "node:util";
import { defineConfig } from "vitest/config";

/*
 * npm run test:db: the database scope tests (tests/db). They run against the
 * production Supabase project in .env.local, so they are built to be
 * harmless (docs/plans/teams-and-reps.md, section 9.6) and only run when
 * ALLOW_DB_TESTS=true is set in the shell for this one run. A value in
 * .env.local (or any file) is ignored on purpose.
 *
 * PowerShell:
 *   $env:ALLOW_DB_TESTS="true"; npm run test:db; Remove-Item Env:ALLOW_DB_TESTS
 */

const root = fileURLToPath(new URL(".", import.meta.url));

if (process.env.ALLOW_DB_TESTS !== "true") {
  throw new Error(
    "Database scope tests are off. They run against the production database, so they need ALLOW_DB_TESTS=true " +
      'set in your shell for this run only. PowerShell: $env:ALLOW_DB_TESTS="true"; npm run test:db; Remove-Item Env:ALLOW_DB_TESTS',
  );
}

const envFile = `${root}.env.local`;
if (!existsSync(envFile)) throw new Error("Database scope tests need .env.local with SUPABASE_URL and SUPABASE_SECRET_KEY.");
const fileEnv = parseEnv(readFileSync(envFile, "utf8")) as Record<string, string>;
if ("ALLOW_DB_TESTS" in fileEnv) {
  throw new Error("Remove ALLOW_DB_TESTS from .env.local. It must only ever be set in the shell for one run.");
}

export default defineConfig({
  resolve: {
    alias: {
      "@": root,
      "server-only": `${root}tests/stubs/server-only.ts`,
    },
  },
  test: {
    include: ["tests/db/**/*.test.ts"],
    environment: "node",
    // One file at a time, tests in order: they share one seeded set of rows.
    fileParallelism: false,
    sequence: { concurrent: false },
    testTimeout: 60_000,
    hookTimeout: 180_000,
    env: {
      SUPABASE_URL: fileEnv.SUPABASE_URL ?? "",
      SUPABASE_SECRET_KEY: fileEnv.SUPABASE_SECRET_KEY ?? "",
      ADMIN_SESSION_SECRET: "zz-test-admin-secret-0123456789abcdefghijklmnop",
      PORTAL_SESSION_SECRET: "zz-test-portal-secret-0123456789abcdefghijklmnop",
      REFERRAL_COOKIE_SECRET: "zz-test-referral-secret-0123456789abcdefghijklm",
      // A stand-in owner, so tests can check "an admin can't be a member" without touching admin_users.
      ADMIN_BOOTSTRAP_EMAIL: "zz-test-owner@example.test",
      // Never send email or call Stripe from a test.
      RESEND_API_KEY: "",
      CONTACT_FROM_EMAIL: "",
      SIGNUP_NOTIFY_EMAILS: "",
      STRIPE_SECRET_KEY: "",
      SITE_URL: "http://localhost:3000",
      ALLOW_DB_TESTS: "true",
    },
  },
});
