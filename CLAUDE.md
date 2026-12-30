# Pathwrite

Headless, framework-agnostic path/wizard/stepper engine. Website: pathwrite.io

## Monorepo layout

npm workspaces. All publishable packages in `packages/`, demo apps in `apps/`.

| Package | Path | Notes |
|---|---|---|
| `@daltonr/pathwrite-core` | `packages/core` | Zero-dep engine in `src/index.ts`; `defineServices` in `src/services.ts`; `checkPath` in `src/check-path.ts` |
| `@daltonr/pathwrite-react` | `packages/react-adapter` | `usePath()` hook, `PathShell` component |
| `@daltonr/pathwrite-angular` | `packages/angular-adapter` | `PathFacade` injectable, RxJS + signals |
| `@daltonr/pathwrite-vue` | `packages/vue-adapter` | `usePath()` composable |
| `@daltonr/pathwrite-svelte` | `packages/svelte-adapter` | Svelte 5 runes-based store |
| `@daltonr/pathwrite-react-native` | `packages/react-native-adapter` | `usePath()` hook, `PathShell` for React Native (Expo / bare) |
| `@daltonr/pathwrite-solid` | `packages/solid-adapter` | `usePath()` signal accessor, `PathShell` component |
| `@daltonr/pathwrite-store` | `packages/store` | `HttpStore` + `LocalStorageStore` + `AsyncStorageStore` persistence, `restoreOrStart` |

Eight published packages in total. Demo apps and `apps/shared-workflows/*` are workspaces but are never published.

## Commands

- `npm run build` - Build all packages (order matters: core first, then adapters + store)
- `npm test` - Run all tests (`vitest run`, then `npm run test:native`, then `npm run test:types`)
- `npm run test:native` - The React Native shell on real React Native: Jest with React Native's preset, over `packages/react-native-adapter/test/**/*.native.test.tsx` (Vitest cannot load React Native's source, and excludes these files)
- `npm run test:types` - Type checks: `*.test-d.ts` assertions (`tsconfig.typecheck.json`), then `tsc` over every test file (`tsconfig.tests.json`; Solid separately via `packages/solid-adapter/tsconfig.tests.json` for its JSX)
- `npm run test:watch` - Watch mode
- `npm run lint` - ESLint over `packages/**/*.{ts,tsx}` (typescript-eslint recommended; `no-explicit-any` is an error in `packages/*/src`, a warning in tests)
- `npm run format` / `npm run format:check` - Prettier over code and config files (`docs/` except the code book's examples, `*.md` and changelogs are excluded)
- `npm run check -w packages/svelte-adapter` - `svelte-check` over `.svelte` files (also runs as the first step of that package's build)
- `npm run clean` - Remove dist/ and .tsbuildinfo artifacts
- `npm run prepublish:check` - Clean, build, test (pre-release gate)
- `npm run verify:frameworks` - Test each packed adapter except Angular's on the oldest and the newest framework version in its peer range; add names to run only those, such as `npm run verify:frameworks -- react vue`
- `npm run verify:angular` - The same for the Angular adapter, and compile the Angular demos with `strictTemplates`
- `npm run publish:all` - Publish all 8 packages to npm
- `npm run docs:check` - Compile the examples in `README.md`, `docs/` and the package READMEs against the built packages (run `npm run build` first), including Angular, Vue and Svelte templates. Fragments are completed automatically; a name that is the reader's own goes in `scripts/docs-examples-context.ts`, a line that must not compile gets a `// TS error` comment, and `<!-- not checked: reason -->` above an example leaves it out
- `npm run book` - Build the annotated code book (`docs/annotated_code/dist/`, HTML and PDF). Its code is read from the source, so it fails when a listing's code has changed: re-read that passage in `docs/annotated_code/chapters/`, then run `npm run book:accept`. `npm run book:check` checks without writing. It cannot check the prose, so when a change makes a sentence untrue, search `docs/annotated_code/chapters/` for it
- `npm run smoke:demos` - Smoke test all demo app startup scripts (the React Native demo is bundled for iOS, Android and web instead, because Metro reports ready before it builds anything)

Run a single test file: `npx vitest run packages/core/test/path-engine.test.ts`

CI (`.github/workflows/ci.yml`) runs `npm ci`, `npm run build`, `npm run lint && npm run format:check`, `npm test`, `npm run docs:check`, `npm run book:check` and `npm run verify:packages` on Node 22 (`.nvmrc`) for pushes to `main` and pull requests, and `npm run verify:frameworks` and `npm run verify:angular` as a separate job for each framework. `npm run prepublish:check` runs the same checks locally; run it before pushing.

## Test structure

Tests live in `packages/*/test/**/*.test.ts`. Vitest config at root `vitest.config.mts`. Tests run against source (not dist) via path aliases. The exception is `*.native.test.tsx` in the React Native adapter, run by Jest (`packages/react-native-adapter/jest.config.cjs`) on real React Native; every other React Native test renders through the DOM stub in `test/__mocks__/react-native.ts`, whose header lists where it differs from React Native.

## Build

TypeScript 5.4, target ES2022, module ES2022, bundler resolution. Each package has its own `tsconfig.json` extending `tsconfig.base.json`. Angular uses `ngc`, Svelte uses `svelte-package`, others use `tsc`.

## Versioning

All 8 packages version together via Changesets (fixed group). Use `npm run changeset` to create a changeset, `npm run version` to bump, `npm run release` to publish.

## Key architecture notes

- `PathEngine` is the core state machine. It takes a `PathDefinition<TData>` and manages navigation, guards, validation, sub-path stacking, and lifecycle hooks.
- All adapters wrap `PathEngine` and expose framework-idiomatic reactive state (hooks/signals/observables/stores).
- Each adapter provides an optional `PathShell` UI component with shared CSS (`packages/shell.css`).
- Persistence uses the observer pattern via `subscribe()` with configurable strategies (onEveryChange, onNext, onSubPathComplete, onComplete, manual).
