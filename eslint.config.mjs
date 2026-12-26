import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";

const eslintConfig = defineConfig([
  ...nextVitals,
  ...nextTs,
  // `any` is used widely across API glue code. Keep it visible as a warning
  // so it can be cleaned up over time without blocking CI. Before this, lint
  // failed on every push, so Typecheck and Build never ran in CI at all.
  {
    rules: {
      "@typescript-eslint/no-explicit-any": "warn",
      // React Compiler advice from eslint-plugin-react-hooks v7. Useful hints,
      // but existing components predate them; keep them visible as warnings.
      "react-hooks/set-state-in-effect": "warn",
      "react-hooks/purity": "warn",
      "react-hooks/preserve-manual-memoization": "warn",
      // Some sign-up and error-page links use a full page load on purpose.
      "@next/next/no-html-link-for-pages": "warn",
    },
  },
  // Node helper scripts and the scraper server are CommonJS on purpose.
  {
    files: ["scripts/**", "genesis-scraper/**", "**/*.js", "**/*.cjs"],
    rules: {
      "@typescript-eslint/no-require-imports": "off",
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
