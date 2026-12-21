// ESLint flat config. Scope: the publishable packages' TypeScript (source and
// tests). Demo apps and framework templates are formatted by Prettier but not
// linted here — framework-specific lint (Svelte / Vue / Angular templates) is
// a separate concern.
import js from "@eslint/js";
import tseslint from "typescript-eslint";
import globals from "globals";

export default tseslint.config(
  {
    ignores: [
      "**/node_modules/**",
      "**/dist/**",
      "**/.angular/**",
      "**/.svelte-kit/**",
      "apps/**",
      "scripts/**",
      "**/*.svelte",
      "**/*.vue",
    ],
  },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    files: ["packages/**/*.{ts,tsx}"],
    languageOptions: { globals: { ...globals.browser, ...globals.node } },
    rules: {
      "@typescript-eslint/no-explicit-any": "error",
      "@typescript-eslint/no-unused-vars": [
        "error",
        { argsIgnorePattern: "^_", varsIgnorePattern: "^_", caughtErrors: "none" },
      ],
      // Empty catch blocks with a comment are used for "best effort" storage calls.
      "no-empty": ["error", { allowEmptyCatch: true }],
    },
  },
  {
    // Tests use `any` to build deliberately malformed inputs and to reach
    // into internals; flag it there, but only shipped source must be free of it.
    files: ["packages/*/test/**/*.{ts,tsx}"],
    rules: {
      "@typescript-eslint/no-explicit-any": "warn",
    },
  },
  {
    // CommonJS tool config (React Native's Jest and Babel config).
    files: ["packages/**/*.cjs"],
    languageOptions: { sourceType: "commonjs", globals: globals.node },
  }
);
