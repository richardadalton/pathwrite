# Pathwrite — headless multi-step path engine for TypeScript

> Pathwrite is a headless, framework-agnostic engine for multi-step flows (wizards, steppers, onboarding, checkout). A flow is a plain TypeScript object (`PathDefinition`) that the zero-dependency engine (`PathEngine`) executes — navigation, guards, validation, skip logic, lifecycle hooks, stack-based sub-paths, and persistence. Framework adapters for React, Vue, Angular, Svelte, SolidJS, and React Native subscribe to the engine and expose its state through each framework's own reactivity; each also ships an optional `PathShell` UI component you can replace at any time.

- npm: `@daltonr/pathwrite-core` (engine) + one adapter per framework + `@daltonr/pathwrite-store` (persistence)
- Repo: https://github.com/richardadalton/pathwrite — full docs in `docs/` (getting started, 12-chapter developer guide, complete core API reference at `docs/reference/core-api.md`)
- License: MIT. Zero runtime dependencies in the core.
- This page describes version 0.22.0.

## Install

```bash
npm install @daltonr/pathwrite-core @daltonr/pathwrite-react          # React
npm install @daltonr/pathwrite-core @daltonr/pathwrite-vue           # Vue 3
npm install @daltonr/pathwrite-core @daltonr/pathwrite-angular       # Angular
npm install @daltonr/pathwrite-core @daltonr/pathwrite-svelte        # Svelte 5
npm install @daltonr/pathwrite-core @daltonr/pathwrite-solid         # SolidJS
npm install @daltonr/pathwrite-core @daltonr/pathwrite-react-native  # React Native
npm install @daltonr/pathwrite-core                                  # framework-agnostic / Node
npm install @daltonr/pathwrite-store                                 # optional persistence backends
```

Supported versions: React 18 and 19, React Native 0.76+, Vue 3.3+, Angular 17 to 22, Svelte 5.26+, Solid 1.9.8+ (not Solid 2).

## The model

Your components read state and call actions — they never own the flow logic:

```tsx
import { PathShell } from "@daltonr/pathwrite-react";
import "@daltonr/pathwrite-react/styles.css";

const signupPath = {
  id: "signup",
  steps: [
    {
      id: "details",
      fieldErrors: ({ data }) => ({
        name:  !data.name  ? "Name is required."  : undefined,
        email: !data.email ? "Email is required." : undefined,
      }),
    },
    { id: "review" },
  ],
  onComplete: async (data) => { await api.createAccount(data); },
};

function App() {
  return (
    <PathShell
      path={signupPath}
      initialData={{ name: "", email: "" }}
      onComplete={() => navigate("/welcome")}
      steps={{
        "signup:details": <DetailsForm />,   // keys are always "pathId:stepId"
        "signup:review": <ReviewPanel />,
      }}
    />
  );
}
```

**Step content is keyed `"pathId:stepId"` in every shell**, never by the bare step id (since 0.16.0). A sub-path's steps go in the same map under the sub-path's own id. For a `StepChoice`, use the selected inner step's id.

`PathShell` renders a progress indicator, step content, and navigation buttons. Swap it for your own UI whenever you need full control — `usePath()` (or the framework equivalent) gives you the raw snapshot and action functions.

## PathDefinition

```ts
interface PathDefinition<TData> {
  id: string;                       // required; appears in events, serialized state, sub-path callbacks
  title?: string;                   // not read by the engine
  steps: (PathStep<TData> | StepChoice<TData>)[];  // required, ordered
  // pending.phase is "completing" while it runs. Return { allowed: false, reason } to refuse the
  // submission: the user stays on the last step and sees the reason (since 0.19.0). Throw if it did not get through.
  onComplete?: (data: TData) => void | GuardResult | Promise<void | GuardResult>;
  subPaths?: PathDefinition[];      // sub-paths this path opens, so saved state can reopen them (since 0.19.0)
  onCancel?: (data: TData) => void | Promise<void>;    // top-level cancel only
  confirmCancel?: string;           // question PathShell's Cancel button asks first; sub-paths need their own
  completionBehaviour?: "stayOnFinal" | "dismiss" | "reset";  // default "stayOnFinal"
}
```

`completionBehaviour`: `"stayOnFinal"` (default) keeps the engine active with `status === "completed"` until `restart()`; `"dismiss"` clears state so `snapshot()` returns `null`; `"reset"` immediately restarts from step 1 with the original `initialData` (kiosk flows).

### PathStep

```ts
interface PathStep<TData> {
  id: string;
  title?: string;
  meta?: Record<string, unknown>;
  shouldSkip?: (ctx) => boolean | Promise<boolean>;
  canMoveNext?: (ctx) => GuardResult | Promise<GuardResult>;      // guard forward navigation
  canMovePrevious?: (ctx) => GuardResult | Promise<GuardResult>;  // guard backward navigation
  // Map of field ID → error message (undefined = no error). When fieldErrors is
  // provided and canMoveNext is NOT, next() is blocked while any message is
  // returned. Must be synchronous; evaluated on every snapshot.
  fieldErrors?: (ctx) => Record<string, string | undefined>;
  // Same shape, but never blocks navigation — purely advisory.
  fieldWarnings?: (ctx) => Record<string, string | undefined>;
  onEnter?: (ctx) => Partial<TData> | void | Promise<Partial<TData> | void>;
  onLeave?: (ctx) => Partial<TData> | void | Promise<Partial<TData> | void>;
  // Fired on the parent step when a sub-path completes / is cancelled; can
  // return a Partial<TData> to merge into the parent's data. `meta` is the
  // object passed to startSubPath() for correlation.
  onSubPathComplete?: (subPathId, subPathData, ctx, meta?) => Partial<TData> | void | Promise<...>;
  onSubPathCancel?: (subPathId, subPathData, ctx, meta?) => Partial<TData> | void | Promise<...>;
}
```

Guards return a `GuardResult`: `true`/`false` or `{ allowed: false, reason: string }` — the reason surfaces on the snapshot as `blockingError`. Hook callbacks receive a `PathStepContext<TData>` containing the current `data` and step info; returning a `Partial<TData>` from `onEnter`/`onLeave` merges it into the path data.

**A navigation commits all at once or not at all.** The new position and every hook's patch appear in one snapshot, after `onEnter` finishes; until then the snapshot shows the step the user is on, with `pending` set. If a guard or hook throws, nothing is committed, the user stays where they were, and `retry()` runs the whole navigation again. Hooks can therefore run more than once: make side effects idempotent.

A `StepChoice` fills one slot in `steps` with one of several forms: `{ id, select: (ctx) => innerStepId, steps: PathStep[] }`. The snapshot's `stepId` is the choice's id and `formId` is the selected inner step's.

## PathEngine

```ts
import { PathEngine } from "@daltonr/pathwrite-core";
const engine = new PathEngine({ observers: [] });  // optional; observers are permanent, wired at construction
```

| Method | Notes |
|---|---|
| `start(def, data?)` | Start (or replace) a path. Throws if the definition has no steps. |
| `restart()` | Tear down without firing lifecycle hooks and restart from step 1 with the original `initialData`. Clears `blockingError`, `hasAttemptedNext`, `isDirty`. |
| `next()` | Advance: runs `canMoveNext`, `onLeave`, `onEnter`. On the last step, completes the path. **This is the only check for "can we go on?"**: on a blocked step it does not move, and `fieldErrors` / `blockingError` say why. |
| `previous()` | Go back: runs `canMovePrevious`, `onLeave`, `onEnter`. No-op on the first step of a top-level path; cancels a sub-path when called on the sub-path's first step. |
| `cancel()` | Cancel the active path (emits `cancelled`) or sub-path (returns to the parent, emits `stateChanged` with cause `"cancel"`; fires `onSubPathCancel`). A top-level cancel also deletes the record saved by `persistence()`, unless `cancelBehaviour: "keep"`. **Never asks for confirmation**; see "Confirming a cancel". |
| `goToStep(stepId)` | Jump by ID, bypassing guards and `shouldSkip`. Throws on unknown ID. |
| `goToStepChecked(stepId)` | Jump by ID while enforcing the appropriate guard (`canMoveNext` when jumping forward, `canMovePrevious` backward); if the guard refuses, it stays put and sets `blockingError`. |
| `setData(key, value)` | Update one data value; rebuilds `fieldErrors`/`fieldWarnings`/`canMovePrevious` synchronously; sets `isDirty` on real change. |
| `resetStep()` | Revert the current step's data to its values at step entry; clears `isDirty`. |
| `startSubPath(def, data?, meta?)` | Push a sub-path; the parent is paused on a stack. `meta` is passed back to `onSubPathComplete`/`onSubPathCancel`. |
| `retry()` | Re-issue the whole failed navigation, guard and hooks included, when `status === "error"`. |
| `suspend()` | Pause to return later: clears any error, emits `suspended` so the app can dismiss the UI, keeps everything else. |
| `validate()` | Set `hasValidated` without navigating. |
| `settled()` | Promise of the snapshot once nothing is in flight. |
| `exportState()` | Full engine state as a JSON-serializable `SerializedPathState` (step position, data, visited tracking, sub-path stack), or `null` when inactive. |
| `snapshot()` | Current `PathSnapshot`, or `null` when no path is active. Each call builds a new object, equal by value: cache the one from the last event if you need a stable reference. |
| `subscribe(listener)` | Removable listener receiving `PathEvent`s; returns unsubscribe. |
| `PathEngine.fromState(state, pathDefinitions, options?)` | *(static)* Reconstruct an engine from serialized state, already positioned on the saved step — no `start()` needed. `pathDefinitions` is a `Record<pathId, PathDefinition>`. |

**Overlapping calls.** While a navigation is in flight (`pending !== null`), any other navigation call, `cancel()`, `retry()`, `suspend()` or `validate()` is dropped, not queued. `start()` and `restart()` supersede the one in flight. `setData()` and `resetStep()` apply at once; a key that a hook patches wins at the commit.

## Confirming a cancel (since 0.18.0)

Cancel is immediate unless the path definition has a `confirmCancel` question:

```ts
const path = { id: "application", confirmCancel: "Discard this application?", steps: [/* ... */] };
```

- `PathShell`'s Cancel button then swaps the footer for the question with **Keep** and **Discard** buttons. Rename them with `labels={{ keep, discard }}`.
- To use your own dialog instead, pass `confirm={(message, snapshot) => boolean | Promise<boolean>}`. Only `true` cancels.
- A sub-path is asked about only if its own definition has a `confirmCancel`.
- `cancel()` called from a step, a custom footer or `usePath()` never asks, and neither does `previous()` on a sub-path's first step. To ask from your own button, call `confirmThenCancel(engine, confirm)`, exported from core and every adapter.
- An answer applies only to the run that was asked about (`snapshot.runId`), so a late "yes" cannot cancel a different path.

## PathSnapshot (what your UI reads)

Key properties (all read-only):

- **Position**: `pathId`, `runId` (identifies this run of the path; not saved, do not render it; add it to hand-built snapshots in TypeScript tests), `confirmCancel`, `stepId`, `stepTitle`, `stepMeta`, `stepIndex` (0-based among visible steps), `stepCount`, `progress` (0.0–1.0), `steps: StepSummary[]` (`{ id, title?, meta?, status: "completed" | "current" | "upcoming" }`), `isFirstStep`, `isLastStep`.
- **Sub-paths**: `nestingLevel` (0 = top level), `rootProgress` (progress of the root path; present only when nested), `parents` (since 0.22.0: the same summary for every waiting path, from the root down to the one that opened this; `[]` at the top level).
- **Activity**: `status: "idle" | "completed" | "error"` (settled states only); `pending: { action, phase } | null` describes a navigation in flight, where `phase` is `"validating" | "leaving" | "entering" | "completing"`; `error: { message, action, phase, retryCount } | null`. Disable navigation buttons while `pending !== null`.
- **Validation & guards**: `canMovePrevious` (synchronous evaluation; an async guard reports `true`), `fieldErrors`, `fieldWarnings` (maps of field ID → message), `blockingError` (reason from the last refusing guard).
- **There is no `snapshot.canMoveNext`** (removed in 0.17.0). Do not disable Next on validity: leave it pressable, call `next()`, and show the errors.
- **Form UX**: `isDirty` (data changed since entering the step), `hasAttemptedNext` (user pressed Next at least once on this step — gate error display on it), `stepEnteredAt` (timestamp), `hasPersistence`, `formId` (selected variant when the step is a StepChoice).
- **Data**: `data: TData` — a shallow copy. Nested objects are shared with the engine, so never mutate them: call `setData()` with a new value.

## Events

```ts
type PathEvent =
  | { type: "stateChanged"; cause: "start" | "next" | "complete" | "previous" | "goToStep"
                                  | "goToStepChecked" | "setData" | "resetStep" | "cancel"
                                  | "suspend" | "validate";   // restart() reports "start"
      snapshot: PathSnapshot }
  | { type: "completed"; pathId: string; data: PathData }
  | { type: "cancelled"; pathId: string; data: PathData }   // top-level path only
  | { type: "suspended"; pathId: string; data: PathData }
  | { type: "resumed"; resumedPathId: string; fromSubPathId: string; snapshot: PathSnapshot }
```

`resumed` means a sub-path **completed**. A `stateChanged` with the cause that finished it (usually `"next"`) comes just before it (since 0.20.0), so a listener that follows the screen needs only `stateChanged`. Cancelling a sub-path emits neither `resumed` nor `cancelled`, only `stateChanged` with cause `"cancel"`. `stateChanged` also fires once per `pending.phase` during a navigation. A retried navigation reports its original cause. Events arrive in the order they happened; those a listener causes arrive after its own call returns.

## Persistence (`@daltonr/pathwrite-store`)

`PathStore` is the backend interface: `save(key, state)`, `load(key)` (returns `null` when absent), `delete(key)`. Implementations shipped: **`HttpStore`** (REST: PUT/GET/DELETE `baseUrl/state/:key`), **`LocalStorageStore`** (browser), **`AsyncStorageStore`** (React Native).

Persistence is wired with the `persistence()` observer and a strategy: `"onNext"` (default), `"onEveryChange"`, `"onSubPathComplete"`, `"onComplete"`, or `"manual"`. The record is deleted when the path completes (kept as an audit record under `"onComplete"`) and when the user cancels the whole path; pass `cancelBehaviour: "keep"` if your Cancel means "close for now". Give the path a `confirmCancel` question so that one stray press cannot delete a draft.

```ts
import { HttpStore, persistence, restoreOrStart } from "@daltonr/pathwrite-store";

const store = new HttpStore({ baseUrl: "/api/wizard" });
const key = "user:123:onboarding";

// Resumes the saved session if there is one, otherwise starts fresh.
const { engine, restored } = await restoreOrStart({
  store,
  key,
  path,
  initialData: {},
  observers: [persistence({ store, key, strategy: "onNext" })],
  // The store could not be read (outage, expired token): return "retry" or "startFresh".
  // Without this option, restoreOrStart() rejects and leaves the stored record alone.
  onLoadFailed: async (error) => ((await askToRetry(error)) ? "retry" : "startFresh"),
});
// Pass `engine` to PathShell or usePath().
```

A saved draft opens on the step the user was on, found by its `id`, even if steps were added, removed or moved in the meantime (since 0.21.0). If that step was removed, the user goes back to the nearest earlier step they had visited, with all answers kept. They are not shown a step added before that point: if it matters, check for its answer in the last step's `canMoveNext`, or give the changed path a new `id` and pass the old definition in `pathDefinitions`. Never change the path `id` alone: a draft whose path cannot be found is deleted. Drafts saved by 0.20 and earlier are not restored.

A path that opens sub-paths should list them, so that a saved one can be reopened: `{ id: "details", subPaths: [addProductPath], steps: [...] }` (since 0.19.0). Without that, or `pathDefinitions`, the user goes back to the step that opened the sub-path.

`PathObserver` is `(event: PathEvent, engine: PathEngine) => void`, registered at construction, never removable — use it for persistence, logging, analytics. The helper `matchesStrategy(strategy, event)` lets custom observers honour the same strategy semantics. `errorPhaseMessage(phase)` maps `snapshot.error.phase` to a human-readable fallback message.

## Framework adapters

| Framework | Package | State API | Shell |
|---|---|---|---|
| React | `@daltonr/pathwrite-react` | `usePath()` hook (`useSyncExternalStore`) | `<PathShell>` |
| Vue 3 | `@daltonr/pathwrite-vue` | `usePath()` composable (`shallowRef` + `onScopeDispose`) | `<PathShell>` |
| Angular | `@daltonr/pathwrite-angular` | `PathFacade` injectable (RxJS `Observable` + `Signal`) | `<pw-shell>` |
| Svelte 5 | `@daltonr/pathwrite-svelte` | `usePath()` (runes-based store) | `PathShell` with a `steps` record + header/footer/completion snippets |
| SolidJS | `@daltonr/pathwrite-solid` | `usePath()` (`createSignal` accessor, `onCleanup`) | `<PathShell>` |
| React Native | `@daltonr/pathwrite-react-native` | `usePath()` hook | `PathShell` (Expo / bare RN) |

All shells share themable CSS (`styles.css` export; CSS custom properties documented in the repo's `docs/reference/shell-css.md`).

**Shell texts (since 0.19.0).** One `labels` prop covers every text a shell writes, for renaming or translating: `labels={{ next: "Weiter", retry: "Erneut versuchen" }}`. Keys: `back`, `next`, `complete`, `loading`, `cancel`, `keep`, `discard`, `noActivePath`, `start`, `allDone`, `startOver`, `errorTitle`, `errorTitleRepeated`, `errorMessage`, `retry`, `fieldName`, `working`, `step`. The older `backLabel`, `nextLabel`, `completeLabel`, `loadingLabel`, `cancelLabel`, `keepLabel` and `discardLabel` props are gone. Since 0.22.0 `labels` can also be a function of the snapshot (`null` while no path is running), for other texts in a sub-path or on one step: `labels={(s) => (s && s.nestingLevel > 0 ? { next: s.isLastStep ? "Save" : "Continue", cancel: "Close" } : {})}`. A sub-path's last step uses `next`, not `complete`.

**Imports.** Each adapter re-exports `PathEngine` and the types needed to write components, including `StepChoice`, `StepSummary` and `ShellLabelsProp` (since 0.22.0). Import the rest, such as `PathObserver`, from `@daltonr/pathwrite-core`.

**Jest** (since 0.22.0). The packages are ES modules, so Jest has to compile them: `transformIgnorePatterns: ["/node_modules/(?!@daltonr/)"]`. In React Native, add `|@daltonr` to the preset's own exceptions instead. Vitest needs no setup.

**Solid steps (since 0.20.0).** A step is `() => <DetailsStep />`; it is no longer given the snapshot. Read it with `usePathContext()`, as in the other adapters.

**Accessibility (web shells, since 0.19.0).** After a move, focus goes to the new step's container, labelled with the step's `title`, so give every step a title. The shell announces its own errors, warnings and progress. Messages you render yourself need their own `role="alert"`.

## Design principles

- **Workflows as artifacts** — a `PathDefinition` is a plain object: package it, version it with semver, test it without mounting anything, share it across web, mobile, and backend simultaneously.
- **Immutable snapshots** — every action produces a new `PathSnapshot`; nothing mutates in place.
- **Type-safe throughout** — `PathDefinition<TData>`, `PathStepContext<TData>`, `PathSnapshot<TData>` are generic over your data shape.
- **Stack-based sub-paths** — `startSubPath()` suspends the current path; completion or cancellation restores the parent with merged data.
- **Batteries included, removable** — `PathShell` for prototyping; drop to `usePath()` for full control.

## Testing

`checkPath(path)` returns a sentence for each mistake in how a definition is put together, or `[]`: no steps, a missing or repeated step `id`, a `StepChoice` with no forms, two different sub-paths with one `id` (since 0.21.0). `start()` makes the same check and throws, so call it only in a test: `expect(checkPath(myPath)).toEqual([])`. It runs none of the path's functions, so it cannot say whether the rules are right.

The engine runs headless — drive a whole flow in a unit test:

```ts
const engine = new PathEngine();
await engine.start(signupPath, { name: "", email: "" });
await engine.setData("name", "Ada");
await engine.next();
expect(engine.snapshot()!.stepId).toBe("review");
```

For the complete API (including the serialized-state format), see `docs/reference/core-api.md` in the repo.
