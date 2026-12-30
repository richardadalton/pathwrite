# Core API Reference

This reference covers `@daltonr/pathwrite-core` — the framework-agnostic engine that all adapters wrap.

---

## PathSnapshot

`engine.snapshot()` returns `null` when no path is active, or a `PathSnapshot` object. The snapshot is a read-only, point-in-time description of the engine's full state.

```typescript
interface PathSnapshot<TData extends PathData = PathData> { ... }
```

### Properties

| Property | Type | Description |
|---|---|---|
| `pathId` | `string` | ID of the active path. |
| `runId` | `number` | Identifies this run of the path. A path or sub-path gets a new one each time it starts and keeps it until it ends, so two runs of the same path can be told apart. Not saved: a restored path has a new one. Do not render it, because a server and a browser would differ. |
| `confirmCancel` | `string \| undefined` | The active path's [`confirmCancel`](#top-level-options) question, if its definition has one. |
| `stepId` | `string` | ID of the current step. |
| `stepTitle` | `string \| undefined` | Value of `step.title`, if defined. |
| `stepMeta` | `Record<string, unknown> \| undefined` | Value of `step.meta`, if defined. |
| `stepIndex` | `number` | 0-based index of the current step among visible (non-skipped) steps. |
| `stepCount` | `number` | Total number of visible steps (excludes confirmed skips). |
| `progress` | `number` | Navigation progress as a fraction: `stepIndex / (stepCount - 1)`. Range `0.0` → `1.0`. `1` for a single-step path, and `1` whenever `status === "completed"`. |
| `steps` | `StepSummary[]` | Summary of every visible step with its status. Source of truth for progress indicators. |
| `isFirstStep` | `boolean` | `true` when `stepIndex === 0`. |
| `isLastStep` | `boolean` | `true` on the last step of the active path. In a sub-path, that is the sub-path, as for `isFirstStep` and `stepIndex`. For a button that says "Submit", check `nestingLevel === 0` too. |
| `nestingLevel` | `number` | `0` for a top-level path; increments by 1 for each nested sub-path. |
| `rootProgress` | `RootProgress \| undefined` | Progress summary of the root (top-level) path. Present only when `nestingLevel > 0`. |
| `parents` | `RootProgress[]` | Progress summary of every path that is waiting for the active one, from the root down to the path that opened it. Empty at the top level. `parents[0]` equals `rootProgress`. |
| `status` | `PathStatus` | The engine's settled state: `"idle"`, `"completed"` or `"error"`. See the status table below. |
| `pending` | `PendingNavigation \| null` | The navigation in flight, as `{ action, phase }`, or `null` when the engine is settled. Every other field describes the last committed state, so during a navigation they still describe the step the user is on. See [`PendingNavigation`](#pendingnavigation). |
| `canMovePrevious` | `boolean` | Synchronous evaluation of the current step's `canMovePrevious` guard. |
| `fieldErrors` | `Record<string, string>` | Map of field ID to error message for the current step. Empty object when no errors or no `fieldErrors` hook. |
| `fieldWarnings` | `Record<string, string>` | Map of field ID to warning message for the current step. Warnings are always shown and never block navigation. |
| `blockingError` | `string \| null` | The `reason` from the most recent `canMoveNext` or `canMovePrevious` returning `{ allowed: false, reason }`. Cleared when a step is entered, and on `start()` / `restart()`. |
| `isDirty` | `boolean` | `true` if any data value has changed since entering the current step (shallow comparison). For a nested shell's `restoreKey` value, only its data counts. Resets to `false` on navigation, `resetStep()`, or `restart()`. |
| `hasAttemptedNext` | `boolean` | `true` once `next()` — or `goToStep` / `goToStepChecked` with `{ validateOnLeave: true }` — has been called on the current step. Tracked **per step id and persistent**: leaving the step and returning later still reports `true`. Scoped to the path instance (a freshly launched sub-path starts clean) and cleared for every step only by `start()` / `restart()`. Use to gate error display until the first submission attempt. |
| `hasValidated` | `boolean` | `true` after `validate()` has been called on this engine. Unlike `hasAttemptedNext` it is global — it does not vary by step. Cleared by `start()` / `restart()`. The shells do not call `validate()`: under a shell, gate errors on the context's `showErrors`, which also covers the shell's `validateWhen` prop. |
| `stepEnteredAt` | `number` | `Date.now()` timestamp when the current step was entered. |
| `hasPersistence` | `boolean` | `true` when the engine was constructed with `PathEngineOptions.hasPersistence: true` (`restoreOrStart` from `@daltonr/pathwrite-store` sets it for you). It says that saving is set up, not that it is working: see [Telling the user whether their work is safe](../developer-guide/05-async.md#telling-the-user-whether-their-work-is-safe). |
| `error` | `{ message: string; action: PendingAction; phase: PendingPhase; retryCount: number } \| null` | Details of the most recent failed navigation. Non-null when `status === "error"`. `action` is the navigation that failed and `phase` is where it failed. `retryCount` starts at `0` and increments on each `retry()`. |
| `formId` | `string \| undefined` | When the current step is a `StepChoice`, this is the ID of the selected inner step variant. `undefined` for regular steps. Use to decide which form component to render. |
| `data` | `TData` | A shallow copy of the current path data. Replacing a top-level key has no effect on the engine, but nested objects and arrays are shared with it: mutating one in place changes the engine's data. Use `setData()` with a new object instead. |

### `PathStatus` values

`status` only ever holds a settled state. A navigation in flight is described by [`pending`](#pendingnavigation), not by `status`.

| Value | Meaning |
|---|---|
| `"idle"` | On a step, waiting for user input. A navigation may still be pending: check `pending` before enabling navigation buttons. |
| `"completed"` | The path has finished and `completionBehaviour` is `"stayOnFinal"` (the default). The engine remains active: `snapshot()` returns a non-null snapshot with all steps marked completed, and `progress === 1`. `PathShell` renders the completion panel. Call `engine.restart()` to start a new run. |
| `"error"` | A navigation failed and committed nothing. `snapshot.error` has details. |

### `PendingNavigation`

```typescript
interface PendingNavigation {
  action: PendingAction;
  phase: PendingPhase;
}

type PendingAction =
  "start" | "startSubPath" | "next" | "previous" | "goToStep" | "goToStepChecked" | "cancel";

type PendingPhase = "validating" | "leaving" | "entering" | "completing";
```

| Phase | Running |
|---|---|
| `"validating"` | `canMoveNext` / `canMovePrevious` |
| `"leaving"` | `onLeave`, or a parent step's `onSubPathCancel` |
| `"entering"` | `shouldSkip` and `onEnter` of the step being entered |
| `"completing"` | `onComplete`, or a parent step's `onSubPathComplete` |

A navigation runs against a private draft and **commits atomically**: the new position, skipped steps and every hook's patch become visible together, in a `stateChanged` with `pending: null` (or in `completed`, if the finished path is dismissed). Each phase change also emits `stateChanged`, with the committed state plus the current `pending`. A snapshot pulled with `snapshot()` mid-flight always equals the last one emitted.

If a guard or hook throws, the draft is dropped: committed state is unchanged, `status` becomes `"error"`, and `snapshot.error` records the `action` and the `phase` it failed in. The one exception is the root `start()` / `restart()`, which commits the first step immediately with `pending: { action: "start", phase: "entering" }`. There is no earlier state to keep on screen, so a failed first `onEnter` leaves that step showing the error.

`PendingPhase` is also the type of `snapshot.error.phase`. Pass it to [`errorPhaseMessage()`](#errorphasemessagephase) for a fallback message.

### `StepSummary`

Each element of `snapshot.steps` is a `StepSummary`:

```typescript
interface StepSummary {
  id:     string;
  title?: string;
  meta?:  Record<string, unknown>;
  status: "completed" | "current" | "upcoming";
}
```

Steps before the current index are `"completed"`, the current step is `"current"`, and later steps are `"upcoming"`.

### `RootProgress`

```typescript
interface RootProgress {
  pathId:    string;
  stepIndex: number;
  stepCount: number;
  progress:  number;        // 0.0 → 1.0
  steps:     StepSummary[];
}
```

Available as `snapshot.rootProgress` when `nestingLevel > 0`. Always reflects the bottom of the sub-path stack (the root path), even when deeply nested. `snapshot.parents` has the same summary for every waiting path.

---

## PathDefinition

`PathDefinition<TData>` describes the shape and behaviour of a path.

### Top-level options

| Option | Type | Default | Description |
|---|---|---|---|
| `id` | `string` | required | Unique identifier for this path. Appears in events, serialized state, and sub-path callbacks. |
| `title` | `string` | — | Optional display title for the path. Not read by the engine; available to shells and your own UI. |
| `steps` | `(PathStep<TData> \| StepChoice<TData>)[]` | required | Ordered array of step definitions. A [`StepChoice`](#stepchoice) slot picks one of several inner steps at entry time. |
| `subPaths` | `readonly PathDefinition[]` | — | The sub-paths this path can open. Needed to reopen one that was unfinished, from a saved draft or in a nested shell with `restoreKey`. It does not limit what `startSubPath()` opens. See [Listing a path's sub-paths](../developer-guide/06-sub-paths.md#listing-a-paths-sub-paths). |
| `onComplete` | `(data: TData) => void \| GuardResult \| Promise<void \| GuardResult>` | — | Called when the top-level path completes (user advances past the last step). Return `{ allowed: false, reason }` to refuse the submission: the user stays on the last step with `reason` as `blockingError`. Throw if it did not get through: `error` is set and `retry()` submits again. See [When the submission does not succeed](../developer-guide/03-defining-paths.md#when-the-submission-does-not-succeed). Can be async — `pending.phase` is `"completing"` while it runs. Not called for sub-paths; see `onSubPathComplete` on the parent step. |
| `onCancel` | `(data: TData) => void \| Promise<void>` | — | Called when the top-level path is cancelled via `cancel()`. Not called for sub-paths; see `onSubPathCancel` on the parent step. |
| `confirmCancel` | `string` | — | The question a `PathShell` asks before its Cancel button cancels this path. Without it, Cancel is immediate. A sub-path is asked about only if its own definition has one. The engine does not act on it: `cancel()` never asks. See [`confirmThenCancel`](#confirmthencancelengine-confirm). |
| `completionBehaviour` | `"stayOnFinal" \| "dismiss" \| "reset"` | `"stayOnFinal"` | Controls engine state after completion. See below. |

### `completionBehaviour`

| Value | Behaviour |
|---|---|
| `"stayOnFinal"` | **(default)** Engine stays active with `status === "completed"`. `snapshot()` returns a non-null snapshot; `PathShell` renders the completion panel. Call `restart()` to begin a new run. |
| `"dismiss"` | Engine clears its state after `onComplete` resolves. `snapshot()` returns `null`. |
| `"reset"` | Engine immediately restarts from step 1 with the original `initialData` after `onComplete` resolves. Useful for kiosk or repeating flows. |

---

## PathStep

`PathStep<TData>` describes one step. Every hook and guard receives a [`PathStepContext`](#pathstepcontext).

| Option | Type | Description |
|---|---|---|
| `id` | `string` | required. Unique within the path. Surfaces as `snapshot.stepId` and is the target of `goToStep()`. |
| `title` | `string` | Optional display title. Surfaces as `snapshot.stepTitle` and `StepSummary.title`. |
| `meta` | `Record<string, unknown>` | Arbitrary data for your UI (icons, section labels, …). Surfaces as `snapshot.stepMeta` and `StepSummary.meta`. Not read by the engine. |
| `shouldSkip` | `(ctx) => boolean \| Promise<boolean>` | Evaluated as the engine passes over the step during `start()`, `next()`, and `previous()`. Return `true` to skip it. Confirmed skips are removed from `snapshot.steps` / `stepCount`. Not evaluated by `goToStep()` / `goToStepChecked()`. An async `shouldSkip` works but logs a one-time warning: `stepCount` and `progress` are approximate until the first navigation. |
| `canMoveNext` | `(ctx) => GuardResult \| Promise<GuardResult>` | Guard run by `next()` (and by `goToStepChecked()` when moving forward). If omitted and `fieldErrors` is defined, the engine derives `canMoveNext` as "no error messages". |
| `canMovePrevious` | `(ctx) => GuardResult \| Promise<GuardResult>` | Guard run by `previous()` (and by `goToStepChecked()` when moving backward). Defaults to allowed. |
| `fieldErrors` | `(ctx) => FieldErrors` | Returns field ID → error message for the step. Evaluated synchronously on every snapshot, where one that throws or is async is reported as `{}`. If the step has no `canMoveNext`, `next()` runs it too, and there one that throws or is async fails the navigation (`status: "error"`). Surfaces as `snapshot.fieldErrors` with `undefined` values dropped. Use the key `"_"` for form-level messages. |
| `fieldWarnings` | `(ctx) => FieldErrors` | Same shape as `fieldErrors`, but purely advisory — never affects `canMoveNext`. Surfaces as `snapshot.fieldWarnings`. |
| `onEnter` | `(ctx) => Partial<TData> \| void \| Promise<…>` | Runs when the step is entered (`pending.phase === "entering"`). Return a patch to merge into the data. Use `ctx.isFirstEntry` to avoid overwriting data on re-entry. |
| `onLeave` | `(ctx) => Partial<TData> \| void \| Promise<…>` | Runs after the guard passes and before the next step is entered (`pending.phase === "leaving"`). Return a patch to merge into the data. |
| `onSubPathComplete` | `(subPathId, subPathData, ctx, meta?) => Partial<TData> \| void \| Promise<…>` | Runs on the parent step when a sub-path launched from it completes. Receives the sub-path's ID and final data, the parent's context, and the `meta` passed to `startSubPath()`. Return a patch for the parent's data. |
| `onSubPathCancel` | `(subPathId, subPathData, ctx, meta?) => Partial<TData> \| void \| Promise<…>` | Runs on the parent step when a sub-path launched from it is cancelled (`cancel()`, or `previous()` on its first step). Same arguments as `onSubPathComplete`, with the sub-path's data at the time of cancellation. |

Hooks and guards that throw put the engine into `status === "error"` with `snapshot.error.phase` set to the phase that was running, and nothing the navigation did is committed; see [`retry()`](#retry).

Every hook's patch is applied only when its navigation commits. A hook may run more than once for one navigation, because [`retry()`](#retry) re-issues the whole navigation after a failure. So hooks with side effects, such as a POST in `onLeave`, must be idempotent.

### `PathStepContext`

```typescript
interface PathStepContext<TData extends PathData = PathData> {
  readonly pathId: string;
  readonly stepId: string;
  readonly data: Readonly<TData>;   // a shallow copy — mutate nothing, return a patch instead
  readonly isFirstEntry: boolean;
}
```

`data` is a shallow copy, and it is `Readonly` only at the top level. Nested objects and arrays are the engine's own, so a hook that mutates one in place (`data.address.city = "…"`) changes committed data at once, and a navigation that then fails does not undo it: only top-level keys and returned patches are reverted. Return a patch with a new object (`{ address: { ...data.address, city: "…" } }`) instead.

`isFirstEntry` is `true` the first time a step is entered within the current path instance and `false` on every re-entry (for example after navigating back and forward again). It is reset by `start()` / `restart()` and is always fresh for a newly launched sub-path.

### `GuardResult`

```typescript
type GuardResult = boolean | { allowed: boolean; reason?: string | null };
```

The return type of `canMoveNext` and `canMovePrevious`. `true` allows; `false` blocks silently; `{ allowed: false, reason: "…" }` blocks and surfaces `reason` as `snapshot.blockingError`. `reason` is ignored when `allowed` is `true`.

### `FieldErrors`

```typescript
type FieldErrors = Record<string, string | undefined>;
```

The return type of `fieldErrors` and `fieldWarnings`. A value of `undefined` (or an omitted key) means "no message for this field". On the snapshot these become `Record<string, string>` with the `undefined`, `null`, and empty-string entries removed.

### `StepChoice`

A `StepChoice` is placed in `steps` in place of a single `PathStep`. On entry the engine calls `select` to decide which of the bundled `steps` to activate; the chosen step's hooks, guards, and validation then apply as normal.

```typescript
interface StepChoice<TData extends PathData = PathData> {
  id: string;                                    // used for progress and goToStep()
  title?: string;
  meta?: Record<string, unknown>;
  select: (ctx: PathStepContext<TData>) => string;  // return the id of one of `steps`
  steps: PathStep<TData>[];
  shouldSkip?: (ctx: PathStepContext<TData>) => boolean | Promise<boolean>;
}
```

`snapshot.stepId` is the choice's own `id`; `snapshot.formId` is the `id` of the selected inner step, so the UI can render the right component; `PathShell` keys the template by it (`"pathId:formId"`), never by the choice's `id`. `select` throws if it returns an id that is not in `steps`. The selection is re-evaluated each time the slot is entered (and on `fromState()` restore), not serialized.

---

## PathEvent

Subscribe with `engine.subscribe(listener)`. The listener receives a `PathEvent` on every meaningful engine state change.

Events are delivered in the order they happened. A listener may act on the engine; the events that causes are delivered once every listener has had the current one, so they arrive after the listener's own call returns, not during it.

```typescript
type PathEvent =
  | { type: "stateChanged"; cause: StateChangeCause; snapshot: PathSnapshot }
  | { type: "completed";    pathId: string; data: PathData }
  | { type: "cancelled";    pathId: string; data: PathData }
  | { type: "suspended";    pathId: string; data: PathData }
  | { type: "resumed";      resumedPathId: string; fromSubPathId: string; snapshot: PathSnapshot };
```

### `StateChangeCause`

```typescript
type StateChangeCause =
  | "start"
  | "next"
  | "previous"
  | "complete"
  | "goToStep"
  | "goToStepChecked"
  | "setData"
  | "resetStep"
  | "cancel"
  | "suspend"
  | "validate";
```

Each value names the public method that triggered the `stateChanged` event, except that `restart()` reports `"start"`. A restart gives the path a new `snapshot.runId`. `"complete"` is emitted when the path transitions to `status === "completed"` (i.e. `completionBehaviour: "stayOnFinal"`). It fires before the `completed` event so observers can distinguish the "engine is now in completed state" snapshot from subsequent navigation. `"cancel"` is the cause when a sub-path is cancelled and the parent becomes active again. A navigation re-run via `retry()` carries the cause of the action that was originally issued (`"next"`, `"cancel"`, …) on every event it emits, because it is that action again: observers such as `matchesStrategy("onNext")` pick moves by that cause. `snapshot.error.retryCount` says how many times it has been retried.

### Event reference

| Event type | When fired | Payload |
|---|---|---|
| `stateChanged` | After every navigation, `setData`, `resetStep`, or `validate` call. Fires once per `pending.phase` while a navigation is in flight, and again when it commits or fails. | `cause: StateChangeCause`, `snapshot: PathSnapshot` |
| `completed` | When the top-level path finishes naturally (user advances past the last step). | `pathId: string`, `data: PathData` (final state) |
| `cancelled` | When the top-level path is cancelled via `cancel()`. | `pathId: string`, `data: PathData` |
| `suspended` | When `suspend()` is called on a settled engine, after the `stateChanged` (cause `"suspend"`) that announces the cleared error. Signals the app to dismiss the UI; the engine's state is otherwise left intact. | `pathId: string`, `data: PathData` |
| `resumed` | When a sub-path **completes** and the parent path is restored, straight after the `stateChanged` that shows the parent. Not emitted for a sub-path cancel. | `resumedPathId: string` (parent path ID), `fromSubPathId: string`, `snapshot: PathSnapshot` |

> While a path is active, every change to its snapshot arrives as a `stateChanged`. A listener that only keeps itself up to date needs no other event, except `completed` and `cancelled` for when there is no path left. A finished sub-path has the cause that finished it, usually `"next"`, and not `"complete"`, which means the whole path.
>
> Cancelling a sub-path emits neither `cancelled` nor `resumed`: the parent is restored and `stateChanged` fires with cause `"cancel"` (once with `pending: { action: "cancel", phase: "leaving" }` while the sub-path is still showing and `onSubPathCancel` runs, then with the parent committed and `pending: null`). The top-level `cancelled` event is only for the root path being cancelled.

---

## Overlapping calls

What a call does while a navigation is in flight (`snapshot.pending !== null`):

| Call | Effect |
|---|---|
| `next`, `previous`, `goToStep`, `goToStepChecked`, `startSubPath`, `cancel`, `retry`, `validate`, `suspend` | **Dropped.** The call returns at once, changes nothing, runs no hook and emits nothing. |
| `start`, `restart` | **Supersede** the navigation in flight. It commits nothing, emits nothing more and begins no further hook. A hook already running is not stopped, but its result is ignored. |
| `setData`, `resetStep` | **Applied at once** to committed data. When the navigation commits, a key that one of its hooks patched wins. |
| `snapshot`, `exportState` | Read committed state. |
| `settled` | Waits for whatever is in flight, including a `start` that supersedes it. |

So a navigation the engine accepts always ends in one of four ways: it commits, it is blocked, it fails with an error, or a later `start()` or `restart()` supersedes it.

- **Editing during completion.** A completed path shows the data `onComplete` was given, which is the data as it was when the final `next()` began. An edit made after that is not submitted, and is dropped when the path completes. If the navigation is blocked or fails, the edit is kept.
- **The promise from a superseded call** resolves when its abandoned hook finishes, so it never resolves if that hook hangs. To wait for the engine, use [`settled()`](#settled).
- **During the very first `start()`**, while an async `shouldSkip` runs, there is no path yet: `snapshot()` is `null`, and calls that need a path fail with "No active path."

---

## PathEngine

### Constructor

```typescript
const engine = new PathEngine<MyData>({ observers: [myObserver] }); // options are optional
```

`TData` (default `PathData`) is the shape of the path data. It types `start`'s definition and initial data, `setData`, `snapshot().data`, the events passed to `subscribe` and the observers. Prefer a `type` alias for it: an `interface` that extends `PathData` carries a string index signature, which makes every key legal for `setData` (values for known keys are still checked).

```typescript
interface PathEngineOptions<TData extends PathData = PathData> {
  observers?:      PathObserver<TData>[];
  hasPersistence?: boolean;
}
```

Observers are wired at construction time and cannot be removed. They run for the engine's entire lifetime. Use `engine.subscribe()` for removable one-off listeners.

Set `hasPersistence: true` when a `PathStore` is attached and will save progress. It is exposed as `snapshot.hasPersistence`. `restoreOrStart()` from `@daltonr/pathwrite-store` sets it automatically.

---

### Instance methods

#### `start(def, data?)`

```typescript
engine.start(def: PathDefinition<TData>, data?: Partial<TData>): Promise<void>
```

Start or restart a path. Throws if the definition has a mistake that [`checkPath()`](#checkpathpath) finds, such as no steps, or two with the same `id`; a path that is already active is then left as it was. Commits the first step immediately and emits `stateChanged` with cause `"start"` and `pending: { action: "start", phase: "entering" }`, then emits again with `pending: null` once the first step's `onEnter` completes. If that `onEnter` throws, the first step stays committed with the error, and `retry()` re-runs it. If a `shouldSkip` throws before the first step is found, the step it belongs to is committed with the error, and `retry()` looks for the first step again. In both cases the promise resolves, as it does for `next()`: read `snapshot.error`.

If a path is already active (or completed), calling `start()` replaces it — sub-path stack included — without firing any lifecycle hooks on the old path. The old path stays committed, and on screen, until the new path's first step has been found (which may take an async `shouldSkip`): `start()` first emits `stateChanged` over the old path with `pending: { action: "start", phase: "entering" }`, and the snapshot never becomes `null` in between. It never nests; use `startSubPath()` for that. Safe to call while a hook or guard of the old path is still running: the abandoned navigation never touches the new path. Clears `blockingError`, `hasAttemptedNext`, `hasValidated`, and any pending error / retry.

---

#### `restart()`

```typescript
engine.restart(): Promise<void>
```

Tear down any active path without firing lifecycle hooks (`onLeave`, `onCancel`, etc.) and restart from step 1 with the original `initialData` that was passed to the most recent `start()` call. Throws, rather than returning a rejected promise, if `start()` has never been called. Like `start()` over an active path, it keeps the current path on screen with `pending: { action: "start", phase: "entering" }` until the new first step is found. Its `stateChanged` events carry cause `"start"`.

Use for "Start over" and retry flows. Clears `blockingError`, `hasAttemptedNext`, `hasValidated`, `isDirty`, and any pending error / retry. Like `start()`, it is safe to call while a navigation is in flight.

---

#### `next()`

```typescript
engine.next(): Promise<void>
```

Advance one step forward. Marks the current step as attempted (`hasAttemptedNext`), runs `canMoveNext` on the current step, then `onLeave` and `onEnter`. If called on the last step (and `canMoveNext` allows), the path completes and emits `completed`.

If a navigation is pending (`pending !== null`) or the path has completed, the call is dropped immediately (concurrent navigation is debounced automatically). Calling it while `status === "error"` clears the error and starts a fresh navigation.

The step, the `onLeave` patch and the `onEnter` patch all commit together once `onEnter` finishes. Until then the snapshot keeps showing the current step, with `pending` set.

If a guard or hook throws, the promise still resolves: nothing is committed, so the user stays on the current step, the engine sets `snapshot.error` and moves to `status === "error"`, and [`retry()`](#retry) can re-issue the navigation. `previous()`, `goToStep()`, `goToStepChecked()`, and a sub-path `cancel()` all follow this same error / retry model.

---

#### `previous()`

```typescript
engine.previous(): Promise<void>
```

Go back one step. Runs `canMovePrevious` (`pending.phase === "validating"`), then `onLeave` (`"leaving"`) and `onEnter` (`"entering"`) — the same phase and commit contract as `next()`. A guard returning `{ allowed: false, reason }` sets `blockingError` and leaves the engine idle on the current step. No-op (silently returns) when already on the first step of a top-level path. If every earlier step turns out to be skipped, it stays on the current step, which then becomes the first one. Cancels a sub-path when called on the sub-path's first step, restoring the parent (see `cancel()`).

---

#### `cancel()`

```typescript
engine.cancel(): Promise<void>
```

Cancel the active path or sub-path. Only acts when no navigation is pending and the path has not completed; otherwise the call is dropped.

`cancel()` never asks for confirmation, even when the path has a `confirmCancel` question. To ask first, use [`confirmThenCancel`](#confirmthencancelengine-confirm).

For a top-level path: clears the engine (`snapshot()` becomes `null`), emits `cancelled`, then awaits `onCancel` if defined. If `onCancel` throws, `cancel()` rejects with the error: the path is gone, so there is no `snapshot.error` to put it in.

For a sub-path: a navigation that pops it and restores the parent, emitting `stateChanged` with cause `"cancel"`. It emits first with `pending: { action: "cancel", phase: "leaving" }` while the sub-path is still showing and the parent step's `onSubPathCancel` runs, then once the parent is committed. No `cancelled` or `resumed` event is emitted. If `onSubPathCancel` throws, nothing is committed: the user stays in the sub-path with `status === "error"`, and `retry()` re-issues the cancel.

---

#### `goToStep(stepId, options?)`

```typescript
engine.goToStep(stepId: string, options?: { validateOnLeave?: boolean }): Promise<void>
```

Jump directly to a step by ID. Calls `onLeave` on the current step and `onEnter` on the target step. Bypasses `canMoveNext`, `canMovePrevious`, and `shouldSkip` — jumping to a step that an earlier navigation skipped makes it visible again (it is removed from the skip cache and counted in `steps` / `stepCount`). Throws synchronously if the step ID is not found. Emits `stateChanged` with cause `"goToStep"`.

Pass `{ validateOnLeave: true }` to mark the **departing** step as attempted before navigating, so `hasAttemptedNext` is `true` when the user returns to it — ideal for tab-style navigation where Next is never clicked.

Targeting the step the path is already on does not navigate: no `onLeave` / `onEnter`, and the step's entry data (for `resetStep()`) is kept. With `validateOnLeave` the step is still marked attempted and `stateChanged` is emitted.

Use for non-linear transitions such as rejection flows or editorial navigation.

---

#### `goToStepChecked(stepId, options?)`

```typescript
engine.goToStepChecked(stepId: string, options?: { validateOnLeave?: boolean }): Promise<void>
```

Jump to a step by ID while still enforcing the guard. Checks `canMoveNext` when the target step is ahead of the current step, or `canMovePrevious` when it is behind. If the guard blocks, navigation does not occur, `blockingError` is set from the guard's `reason`, and `stateChanged` is still emitted so the UI can react. `shouldSkip` is not evaluated. Throws synchronously if the step ID is not found. Emits `stateChanged` with cause `"goToStepChecked"`.

Accepts the same `{ validateOnLeave }` option as `goToStep()`, and targeting the current step behaves the same way (no guard, no hooks, `validateOnLeave` still marks the step attempted).

---

#### `setData(key, value)`

```typescript
engine.setData<K extends string & keyof TData>(key: K, value: TData[K]): Promise<void>
```

Update a single data value. Emits `stateChanged` with cause `"setData"`. Sets `isDirty` to `true` if the new value differs from the entry value (shallow comparison). Rebuilds `fieldErrors`, `fieldWarnings` and `canMovePrevious` synchronously on the new snapshot. No-op once the path has `completed`.

---

#### `resetStep()`

```typescript
engine.resetStep(): Promise<void>
```

Revert the current step's data to the values it had when the step was entered, before its `onEnter` patch. Anything typed while the step was still loading counts as part of those values, so it is kept. Sets `isDirty` to `false`. Emits `stateChanged` with cause `"resetStep"`. Does not re-run `onEnter`. No-op once the path has `completed`. Useful for "Clear" or "Undo Changes" buttons.

---

#### `startSubPath(def, data?, meta?)`

```typescript
engine.startSubPath(
  def:   PathDefinition,
  data?: PathData,
  meta?: Record<string, unknown>
): Promise<void>
```

Push a sub-path on top of the current active path. The parent is paused and preserved on the stack. Throws if no path is active, or if the definition has a mistake that [`checkPath()`](#checkpathpath) finds; dropped (like any navigation) while a navigation is pending, so it cannot be launched from inside a hook such as `onEnter`. Calling it while `status === "error"` clears the error, as any navigation does. The parent stays on screen, with `pending: { action: "startSubPath", phase: "entering" }`, until the sub-path's first `onEnter` finishes and the sub-path commits. If that `onEnter` throws, the sub-path is never pushed and the parent step shows the error. The optional `meta` object is passed back unchanged to `onSubPathComplete` and `onSubPathCancel` on the parent step.

---

#### `suspend()`

```typescript
engine.suspend(): Promise<void>
```

Pause the path with the intent to return later. Only acts when a path is active and the engine is settled (no navigation pending, and `status` is `"idle"` or `"error"`); otherwise it resolves without doing anything. It clears `snapshot.error` and any pending retry, sets `status` to `"idle"`, emits `stateChanged` with cause `"suspend"` carrying the cleared snapshot, then emits a `suspended` event (`{ type: "suspended", pathId, data }`). All other state and data are left intact — nothing is torn down.

Use it for a "Leave" button of your own; the shells have none. It does not save anything. Listen for `suspended` to dismiss the UI (close the modal, navigate away); a persistence observer keeps the saved state, and `restoreOrStart()` from `@daltonr/pathwrite-store` resumes it when the user returns.

---

#### `retry()`

```typescript
engine.retry(): Promise<void>
```

Re-issue the navigation that failed (`snapshot.error.action`) when `snapshot.status === "error"`. Clears `snapshot.error`, increments `retryCount`, and runs the navigation again from the start. A failed navigation committed nothing, so its guard and every hook before the failure run again. For example, a `next()` whose target's `onEnter` threw re-runs `canMoveNext`, `onLeave` and `onEnter`. Hooks with side effects must therefore be idempotent. Every event of the re-run, including a repeat failure, carries the original action's cause: a retried `next()` reports `"next"`. No-op when there is no pending error or while a navigation is pending.

---

#### `settled()`

```typescript
engine.settled(): Promise<PathSnapshot<TData> | null>
```

Resolves with the snapshot once no navigation is in flight (`snapshot.pending === null`). Resolves immediately when the engine is already settled. Useful in tests, during server rendering, and for persistence that must not capture a half-finished navigation.

---

#### `validate()`

```typescript
engine.validate(): void
```

Mark the engine as validation-attempted without navigating. Sets `snapshot.hasValidated` to `true` and emits `stateChanged` with cause `"validate"`. Only acts when a path is active and the engine is settled (no navigation pending, and `status` is `"idle"` or `"error"`). Intended for an outer shell to reveal every inner step's errors at once (for example when the outer Next is clicked over a tabbed inner shell). Cleared by `start()` / `restart()`.

---

#### `exportState()`

```typescript
engine.exportState(): SerializedPathState | null
```

Return the full current engine state as a plain JSON-serializable object, or `null` if no path is active. The serialized state includes the current step position, all path data, visited / attempted / skipped step tracking, the current step's entry data, `hasValidated`, `blockingError`, the root path's `initialData`, and the full sub-path stack. See [`SerializedPathState`](#serializedpathstate) for the shape.

Pass the result to `PathEngine.fromState()` to restore the engine later.

---

#### `snapshot()`

```typescript
engine.snapshot(): PathSnapshot<TData> | null
```

Synchronous read of the current snapshot. Returns `null` when no path is active (before `start()` is called, after cancellation, or after completion with `completionBehaviour: "dismiss"`).

With the default `completionBehaviour: "stayOnFinal"`, `snapshot()` returns a non-null snapshot with `status === "completed"` after the path finishes — the engine remains active and `restart()` can be called to begin a new run.

Every call builds and returns a **new** object (snapshots are value objects; `data` is a fresh copy each time), so two calls between events are equal by value but not by reference. Adapters that need a stable reference for change detection (for example React's `useSyncExternalStore`) cache the snapshot delivered with each event rather than calling `snapshot()` on every render. Synchronous guards and `fieldErrors` / `fieldWarnings` hooks are evaluated on each call.

---

#### `subscribe(listener)`

```typescript
engine.subscribe(listener: (event: PathEvent<TData>) => void): () => void
```

Subscribe to engine events. Returns an unsubscribe function. Call it to remove the listener:

```typescript
const unsubscribe = engine.subscribe((event) => {
  if (event.type === "completed") {
    console.log("Done:", event.data);
    unsubscribe();
  }
});
```

For permanent listeners that run for the engine's lifetime, use `observers` in the constructor instead.

---

### Static methods

#### `PathEngine.fromState(state, pathDefinitions, options?)`

```typescript
PathEngine.fromState<TData extends PathData = PathData>(
  state:           SerializedPathState,
  pathDefinitions: Record<string, PathDefinition>,
  options?:        PathEngineOptions<TData>
): PathEngine<TData>
```

Reconstruct a working engine from serialized state. The engine is already positioned on the correct step — no `start()` call is needed. Throws if `state.version` is unsupported or if a path ID in the state (active path or any stack entry) is neither in `pathDefinitions` nor in the `subPaths` of a path that is, at any depth. The definitions are not checked for mistakes, so that one never costs a user their draft. `exportState()` reads committed state only, so a state exported mid-navigation describes the step the user was on, not the one being entered. `"completed"` is kept and `"error"` is dropped (the failed navigation cannot be serialized for retry). States saved by older versions may carry a transient `_status` such as `"entering"`; it comes back as `"idle"`. Pass the same `observers` you would use on a fresh engine:

```typescript
import { PathEngine } from "@daltonr/pathwrite-core";
import { persistence } from "@daltonr/pathwrite-store";

const saved = await store.load(key);
if (!saved) throw new Error("Nothing saved yet");

const engine = PathEngine.fromState(saved, { [path.id]: path }, {
  observers: [persistence({ store, key })],
  hasPersistence: true,
});
// engine is on the saved step, ready to navigate
```

`restoreOrStart()` from `@daltonr/pathwrite-store` wraps this load / restore-or-start pattern in one call.

---

## SerializedPathState

The plain-object shape produced by `exportState()` and consumed by `PathEngine.fromState()`. Only state is serialized — never the path definition, which must be supplied again on restore.

```typescript
interface SerializedPathState {
  version: 2;
  pathId: string;
  currentStepId: string;
  earlierStepIds: string[];          // visited steps before it, in the order of the path
  data: PathData;
  visitedStepIds: string[];
  attemptedStepIds?: string[];       // drives hasAttemptedNext
  skippedStepIds?: string[];         // drives stepCount / progress until the next navigation
  stepEntryData?: PathData;          // drives resetStep() and isDirty
  stepEnteredAt?: number;
  pathStack: Array<{
    pathId: string;
    currentStepId: string;
    earlierStepIds: string[];
    data: PathData;
    visitedStepIds: string[];
    attemptedStepIds?: string[];
    skippedStepIds?: string[];
    subPathMeta?: Record<string, unknown>;
    stepEntryData?: PathData;
    stepEnteredAt?: number;
  }>;
  _status: PathStatus;
  hasValidated?: boolean;
  blockingError?: string | null;
  initialData?: PathData;            // what restart() resets to after a restore
}
```

Every optional field is written by the engine but may be absent; if so, `fromState()` falls back to an empty value (no attempted or skipped steps, `hasValidated: false`, `blockingError: null`, `initialData: {}`, `stepEntryData` = `data`). If the definition no longer has the step `currentStepId`, the user goes back to the last of `earlierStepIds` that it does have: see [When the workflow has changed](../developer-guide/09-persistence.md#when-the-workflow-has-changed). `StepChoice` selections are re-derived from the data rather than stored.

---

## RestoreKeyValue

What a nested shell with `restoreKey` stores under `data[restoreKey]` in the outer path, updated on every change of the inner path:

```typescript
interface RestoreKeyValue<TData extends PathData = PathData> {
  data: TData;                          // the inner path's own data, for the outer path to read
  serializedState: SerializedPathState; // what the inner shell restores from on remount
}
```

While a sub-path is open in the inner shell, `data` is still the inner path's own. What was entered in the sub-path is in `serializedState`, and reaches `data` through `onSubPathComplete`.

---

## PathStore interface

`PathStore` is the interface that persistence backends must implement. Provide it to `persistence()` / `restoreOrStart()` from `@daltonr/pathwrite-store`, or use it directly with `engine.exportState()` / `PathEngine.fromState()`.

```typescript
interface PathStore {
  save(key: string, state: SerializedPathState): Promise<void>;
  load(key: string): Promise<SerializedPathState | null>;
  delete(key: string): Promise<void>;
}
```

| Method | Description |
|---|---|
| `save(key, state)` | Persist the serialized engine state under the given key. |
| `load(key)` | Retrieve a previously saved state. Returns `null` if no state exists for the key. |
| `delete(key)` | Remove the stored state for the given key (e.g. after path completion). |

`@daltonr/pathwrite-store` provides three implementations:
- **`HttpStore`** — saves state to a REST API (`PUT /baseUrl/state/:key`, `GET /baseUrl/state/:key`, `DELETE /baseUrl/state/:key`). Each URL is overridable with the `saveUrl` / `loadUrl` / `deleteUrl` options.
- **`LocalStorageStore`** — saves state to `window.localStorage` (browser only).
- **`AsyncStorageStore`** — saves state through an `AsyncStorage`-style adapter (React Native).

---

## PathObserver type

```typescript
type PathObserver = (event: PathEvent, engine: PathEngine) => void;
```

A `PathObserver` is a function registered at engine construction time. Observers cannot be removed and run for the engine's entire lifetime. The second argument is the engine itself, giving the observer access to `engine.exportState()`, `engine.snapshot()`, etc.

```typescript
const logger: PathObserver = (event) =>
  console.log(`[wizard] ${event.type}`, "cause" in event ? event.cause : "");

const engine = new PathEngine({ observers: [logger] });
```

Multiple observers compose freely — each receives the same events independently:

```typescript
const engine = new PathEngine({
  observers: [
    persistence({ store, key: "user:123:onboarding" }),
    logger,
    analyticsObserver,
  ],
});
```

For removable one-off listeners, use `engine.subscribe()` instead.

A listener or observer that throws is isolated: the engine logs the error with `console.error`, carries on notifying the remaining listeners, and the navigation that emitted the event is unaffected.

---

## ProgressLayout

```typescript
type ProgressLayout = "merged" | "split" | "rootOnly" | "activeOnly";
```

Shared by every adapter's `PathShell` as its `progressLayout` prop. Controls how progress bars are rendered while a sub-path is active (`nestingLevel > 0`), using `snapshot.rootProgress` for the root bar:

| Value | Behaviour |
|---|---|
| `"merged"` | **(default)** Root and sub-path bars in one card |
| `"split"` | Root and sub-path bars as separate cards |
| `"rootOnly"` | Only the root bar — the sub-path bar is hidden |
| `"activeOnly"` | Only the active (sub-path) bar — the root bar is hidden |

---

## Utility functions

### `checkPath(path)`

```typescript
function checkPath<TData extends PathData = PathData>(path: PathDefinition<TData>): string[]
```

Looks for mistakes in how a path is put together, in it and in every sub-path it lists in `subPaths`, and returns a sentence for each, or `[]`. It calls none of the path's functions. `start()`, `startSubPath()` and the store's `restoreOrStart()` check for the same mistakes and throw, so call it only in a test of a workflow that has no app yet. See [Mistakes in a definition](../developer-guide/03-defining-paths.md#mistakes-in-a-definition).

---

### `matchesStrategy(strategy, event)`

```typescript
function matchesStrategy(strategy: ObserverStrategy, event: PathEvent): boolean
```

Returns `true` if the given event should trigger work under the given `ObserverStrategy`. Use this when writing custom `PathObserver` implementations so your observer honours the same strategy semantics as the built-in persistence helpers:

```typescript
const observer: PathObserver = (event, engine) => {
  if (matchesStrategy("onNext", event)) {
    store.save(key, engine.exportState()!);
  }
};
```

The `ObserverStrategy` values and when `matchesStrategy` returns `true` for each:

| Strategy | Fires when |
|---|---|
| `"onEveryChange"` | A `stateChanged` event where `pending` is `null` and `status` is `"idle"` or `"error"` |
| `"onNext"` | A `stateChanged` event caused by `next` (including one that finishes a sub-path) or by a sub-path `cancel`, where `pending` is `null` and `status` is `"idle"` or `"error"` |
| `"onSubPathComplete"` | A `"resumed"` event (a sub-path finished and the parent resumed — not a cancel) |
| `"onComplete"` | A `"completed"` event |
| `"manual"` | Never — caller decides when to save |

---

### `confirmThenCancel(engine, confirm)`

```typescript
function confirmThenCancel<TData extends PathData = PathData>(
  engine: PathEngine<TData>,
  confirm: (message: string, snapshot: PathSnapshot<TData>) => boolean | Promise<boolean>
): Promise<void>
```

Cancels the active path, asking its `confirmCancel` question first. This is what the Cancel button in every `PathShell` does. Call it from a Cancel button of your own that should ask the same question. Every adapter re-exports it.

- A path with no `confirmCancel` is cancelled at once, and `confirm` is not called.
- Only `true` cancels. If `confirm` throws or rejects, the error is logged and the path is kept.
- The answer applies only to the run that was asked about. If that run has ended by the time the user says yes, nothing is cancelled.
- While a question is open, asking again about the same run does nothing.
- Like `cancel()`, it does nothing while a navigation is pending or once the path has completed. That applies both when it is called and when the answer arrives.

```typescript
await confirmThenCancel(engine, (message) => window.confirm(message));
```

If you are writing a shell, `createCancelPrompt(onChange)` holds the state behind the built-in Keep / Discard panel, and `cancelQuestionApplies(question, snapshot)` says whether to draw it. Both are exported from core.

For a shell on the web, `createFocusKeeper()` keeps [keyboard focus](../developer-guide/02-adapters.md#keyboard-focus) in place as the path moves. Call `update(root, snapshot)` each time a new snapshot has been drawn, and `stop()` on unmount. `root` is the shell's element; the step's container in it must have the class `pw-shell__body`, and the button that retries `pw-shell__btn--retry`.

For `restoreKey`, `nestedShellState(event, engine, path)` gives what to store in the outer path after an event, and `restoreNestedShell(path, stored)` rebuilds the engine from it.

`closeUnlistedSubPaths(state, definitions)` returns `state` without any open sub-path that `definitions` does not lead to, so that `fromState()` can restore the rest. It warns in the console when it closes one. `restoreOrStart()` and `restoreNestedShell()` use it.

---

### `shellLabels(labels?, snapshot?)`

```typescript
function shellLabels(labels?: ShellLabelsProp, snapshot?: PathSnapshot | null): ShellLabels
```

Fills in the English text for every label that is missing or `undefined`. The shells call it on their `labels` prop; call it in a shell of your own to take the same prop. [Every label](../developer-guide/02-adapters.md#labels) is listed in the adapters guide.

---

### `errorPhaseMessage(phase)`

```typescript
function errorPhaseMessage(phase: PendingPhase): string
```

Converts an `error.phase` value (`PendingPhase`) from `snapshot.error` into a human-readable fallback message. `PathShell` shows it in the error panel, unless its `labels` have an `errorMessage` of their own.

| Phase | Message |
|---|---|
| `"entering"` | `"Failed to load this step."` |
| `"validating"` | `"The check could not be completed."` |
| `"leaving"` | `"Failed to save your progress."` |
| `"completing"` | `"Your submission could not be sent."` |
| anything else | `"An unexpected error occurred."` |

Call it directly when building a custom shell or error display:

```typescript
const message = errorPhaseMessage(snapshot.error!.phase);
```

---

### `formatFieldKey(key)`

```typescript
function formatFieldKey(key: string): string
```

Converts a camelCase or lowercase field key into a display label: `"firstName"` → `"First Name"`, `"email"` → `"Email"`. The shells use it in the automatic `fieldErrors` / `fieldWarnings` summary, unless their `labels` have a `fieldName` of their own; call it when building your own.

---

## Services

`@daltonr/pathwrite-core` also exports a small helper for the async service calls that guards and hooks tend to make.

### `defineServices(config, options?)`

```typescript
function defineServices<T extends Record<string, (...args: any[]) => Promise<any>>>(
  config:   { [K in keyof T]: { fn: T[K]; cache: "auto" | "none"; maxAgeMs?: number; retry?: number } },
  options?: { storage?: SyncServiceStorage | AsyncServiceStorage; keyPrefix?: string }
): T & {
  prefetch(manifest?: { [K in keyof T]?: Parameters<T[K]>[] }): Promise<void>;
  clear<K extends keyof T>(method: K, ...args: Parameters<T[K]>): Promise<void>;
}
```

Wraps a set of async functions with caching (`cache: "auto"` memoises the first result per argument list and deduplicates concurrent calls; `"none"` always calls through), optional retry with exponential back-off, and an optional persistent cache (`localStorage`, React Native `AsyncStorage`, or anything with the same `getItem` / `setItem` / `removeItem` shape). `keyPrefix` defaults to `"pw-svc:"`. `services.prefetch()` warms every zero-argument `"auto"` method; pass a manifest to warm specific argument lists. `maxAgeMs` limits how long an answer is used; without it, one in `storage` is kept until `services.clear(method, ...args)` removes it.

### `ServiceUnavailableError`

```typescript
class ServiceUnavailableError extends Error {
  readonly method:   string;   // the service method name
  readonly attempts: number;   // retry + 1
  readonly cause:    unknown;  // the last underlying error
}
```

Thrown by a service method once its `retry` budget is exhausted. Catch it in a guard to return `{ allowed: false, reason }` instead of letting the engine enter `status === "error"`.

See [Services](../developer-guide/08-services.md) in the developer guide for the full model and worked examples.

---

© 2026 Devjoy Ltd. MIT License.
