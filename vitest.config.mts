import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

/*
 * npm test: unit tests only (tests/unit). Never touches a database, never
 * sends email, never calls Stripe. The database scope tests have their own
 * config (vitest.db.config.mts) behind ALLOW_DB_TESTS.
 */

const root = fileURLToPath(new URL(".", import.meta.url));

export default defineConfig({
  resolve: {
    alias: {
      "@": root,
      // "server-only" throws outside a React Server Components build; tests stand in for the server.
      "server-only": `${root}tests/stubs/server-only.ts`,
    },
  },
  test: {
    include: ["tests/unit/**/*.test.ts"],
    environment: "node",
    // No real keys, ever: unit tests build emails and tokens with local stand-ins only.
    env: {
      RESEND_API_KEY: "",
      STRIPE_SECRET_KEY: "",
      SUPABASE_URL: "",
      SUPABASE_SECRET_KEY: "",
    },
  },
});
