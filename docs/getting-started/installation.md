# Installation

## Pick your packages

Every Pathwrite project needs two packages: the core engine and the adapter for your framework. The core is always `@daltonr/pathwrite-core`; choose the adapter that matches your stack.

```bash
# React
npm install @daltonr/pathwrite-core @daltonr/pathwrite-react

# Vue 3
npm install @daltonr/pathwrite-core @daltonr/pathwrite-vue

# Angular
npm install @daltonr/pathwrite-core @daltonr/pathwrite-angular

# Svelte 5
npm install @daltonr/pathwrite-core @daltonr/pathwrite-svelte

# SolidJS
npm install @daltonr/pathwrite-core @daltonr/pathwrite-solid

# React Native
npm install @daltonr/pathwrite-core @daltonr/pathwrite-react-native

# Framework-agnostic / Node (no UI)
npm install @daltonr/pathwrite-core
```

If you want to persist wizard state to `localStorage` or a REST API, also install:

```bash
npm install @daltonr/pathwrite-store
```

## Peer dependencies

Each adapter has peer dependencies that must already be present in your project.

| Adapter | Required peer dependency |
|---|---|
| `@daltonr/pathwrite-react` | `react >= 18.0.0 < 20` |
| `@daltonr/pathwrite-vue` | `vue >= 3.3.0 < 4` |
| `@daltonr/pathwrite-angular` | `@angular/core >= 17.0.0 < 23`, `@angular/common >= 17.0.0 < 23`, `rxjs ^7.0.0` |
| `@daltonr/pathwrite-svelte` | `svelte >= 5.26.0 < 6` |
| `@daltonr/pathwrite-solid` | `solid-js >= 1.9.8 < 2` |
| `@daltonr/pathwrite-react-native` | `react >= 18.0.0 < 20`, `react-native >= 0.76.0 < 1` |

`@angular/forms` is an optional peer dependency of the Angular adapter (required only if you use `syncFormGroup`).

`@daltonr/pathwrite-core` has zero dependencies.

## Verify the install

The quickest confirmation is to import `PathEngine` from the core package and check that TypeScript resolves it without errors:

```ts
import { PathEngine } from "@daltonr/pathwrite-core";

// If this line compiles without errors, the package resolved correctly.
const engine = new PathEngine();
```

You do not need to call any methods — the import alone confirms the package is on your module graph. If the import fails, check that `node_modules/@daltonr/pathwrite-core/dist/index.js` exists and that your `tsconfig.json` uses `"moduleResolution": "bundler"` or `"node16"`/`"nodenext"`.

## Run a demo app

The repository includes working demo applications for every adapter. Running one is the fastest way to see Pathwrite in action before writing any code.

The demos live under `apps/<framework>-demos/` and each one has a `demo:<framework>:<name>` script in the root `package.json`. From the monorepo root:

```bash
npm install
npm run build              # demos consume the workspace packages, so build first
npm run demo:react:wizard  # React multi-step demo (Vite dev server)
npm run demo:vue:wizard    # Vue
npm run demo:angular:form  # Angular
npm run demo:svelte:wizard # Svelte
npm run demo:solid:wizard  # SolidJS
npm run demo:rn            # React Native showcase (Expo)
```

Run `npm run | grep demo:` to list every demo script, or `cd` into a demo directory and `npm start` there. `npm run smoke:demos` starts every demo in turn and checks that each one boots.

Each demo app is a self-contained example that covers path definition, step navigation, validation, and completion handling.

© 2026 Devjoy Ltd. MIT License.
