import { fileURLToPath, URL } from "url";
import { defineConfig } from "vitest/config";
import { svelte } from "@sveltejs/vite-plugin-svelte";
import solid from "vite-plugin-solid";

export default defineConfig({
  plugins: [
    svelte({ hot: false }),
    // Scoped to solid-adapter only so the babel-preset-solid JSX transform
    // doesn't interfere with React/Svelte test files elsewhere in the suite.
    solid({ include: ["**/packages/solid-adapter/**"] }),
  ],
  test: {
    // Explicitly pin to Node so vite-plugin-solid doesn't promote jsdom globally.
    // Individual test files that need a DOM override this with // @vitest-environment jsdom.
    environment: "node",
    include: [
      "packages/**/test/**/*.test.ts",
      "packages/**/test/**/*.test.tsx",
      "apps/shared-workflows/**/test/**/*.test.ts",
      // Properties over the demo path definitions. These live outside
      // packages/ on purpose: they import demo app source, and the
      // published engine's test suite must not depend on unpublished demos.
      "apps/demo-path-tests/test/**/*.test.ts",
      "apps/conversation-adapter/test/**/*.test.ts",
    ],
    // The real-React-Native suite runs under Jest (packages/react-native-adapter/jest.config.cjs).
    exclude: ["**/node_modules/**", "**/*.native.test.tsx"],
  },
  resolve: {
    alias: {
      "@daltonr/pathwrite-demo-workflow-insurance-claim": fileURLToPath(
        new URL("apps/shared-workflows/demo-workflow-insurance-claim/src/index.ts", import.meta.url)
      ),
      "@daltonr/pathwrite-demo-workflow-job-application": fileURLToPath(
        new URL("apps/shared-workflows/demo-workflow-job-application/src/index.ts", import.meta.url)
      ),
      "#test-utils/console": fileURLToPath(new URL("test-utils/console.ts", import.meta.url)),
      "#test-utils/scenarios": fileURLToPath(new URL("test-utils/scenarios.ts", import.meta.url)),
      "#test-utils/parity": fileURLToPath(new URL("test-utils/parity.ts", import.meta.url)),
      "#test-utils/shell-focus": fileURLToPath(new URL("test-utils/shell-focus.ts", import.meta.url)),
      "#test-utils/shell-labels": fileURLToPath(new URL("test-utils/shell-labels.ts", import.meta.url)),
      "#test-utils/shell-safety": fileURLToPath(new URL("test-utils/shell-safety.ts", import.meta.url)),
      "#test-utils/shell-accessibility": fileURLToPath(
        new URL("test-utils/shell-accessibility.ts", import.meta.url)
      ),
      "#test-utils/confirm-cancel-shell": fileURLToPath(
        new URL("test-utils/confirm-cancel-shell.ts", import.meta.url)
      ),
      "@daltonr/pathwrite-core": fileURLToPath(new URL("packages/core/src/index.ts", import.meta.url)),
      "@daltonr/pathwrite-angular/shell": fileURLToPath(
        new URL("packages/angular-adapter/src/shell.ts", import.meta.url)
      ),
      "@daltonr/pathwrite-angular": fileURLToPath(
        new URL("packages/angular-adapter/src/index.ts", import.meta.url)
      ),
      "@daltonr/pathwrite-react": fileURLToPath(
        new URL("packages/react-adapter/src/index.ts", import.meta.url)
      ),
      "@daltonr/pathwrite-react-native": fileURLToPath(
        new URL("packages/react-native-adapter/src/index.tsx", import.meta.url)
      ),
      "@daltonr/pathwrite-vue": fileURLToPath(new URL("packages/vue-adapter/src/index.ts", import.meta.url)),
      "@daltonr/pathwrite-svelte": fileURLToPath(
        new URL("packages/svelte-adapter/src/index.svelte.ts", import.meta.url)
      ),
      "@daltonr/pathwrite-solid": fileURLToPath(
        new URL("packages/solid-adapter/src/index.tsx", import.meta.url)
      ),
      "react-native": fileURLToPath(
        new URL("packages/react-native-adapter/test/__mocks__/react-native.ts", import.meta.url)
      ),
    },
  },
});
