import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";

const eslintConfig = defineConfig([
  ...nextVitals,
  ...nextTs,
  // Portal pages and components reach the database only through
  // lib/portal/data.ts (reads) and app/portal/_actions (writes), which scope
  // everything to the session. See docs/plans/teams-and-reps.md, section 2.2.
  {
    files: ["app/portal/**", "components/portal/**"],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          paths: [
            { name: "@/lib/supabase-admin", message: "Portal code reads through lib/portal/data.ts, which scopes to the session." },
            { name: "@/lib/admin/data", message: "Admin reads are unscoped. Use lib/portal/data.ts." },
            { name: "@/lib/teams/data", message: "Team reads are unscoped. Use lib/portal/data.ts." },
          ],
          patterns: [
            { group: ["**/supabase-admin", "**/admin/data", "**/teams/data"], message: "Portal code reads through lib/portal/data.ts." },
          ],
        },
      ],
    },
  },
  // Override default ignores of eslint-config-next.
  globalIgnores([
    // Default ignores of eslint-config-next:
    ".next/**",
    "out/**",
    "build/**",
    "next-env.d.ts",
  ]),
]);

export default eslintConfig;
