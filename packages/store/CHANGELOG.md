# @daltonr/pathwrite-store

## 0.22.0

### Patch Changes

- 9509115: **A draft reopened while its last save is under way no longer loses that save.** When one page closed and another opened the same draft in the same moment, as React does when a component is remounted, `restoreOrStart()` could read the record from before the closing page's `flush()`, and the new page then saved over it. `restoreOrStart()` now waits for saves to the same store and key that have not landed, and `flush()` writes to a synchronous store such as `localStorage` before it returns.
- Updated dependencies [a1b2dbf]
- Updated dependencies [dc56992]
- Updated dependencies [dc56992]
  - @daltonr/pathwrite-core@0.22.0

## 0.21.0

### Minor Changes

- ffa3b37: **A path with a mistake in its definition no longer starts.** Two steps with the same `id` used to run, and report the wrong position. `start()`, `startSubPath()` and `restoreOrStart()` now throw, and the message lists every mistake: a path with no steps, a missing or repeated `id`, a `StepChoice` with nothing to choose from or a repeated form, and two different sub-paths with the same `id`. Sub-paths listed in `subPaths` are checked with the path.

  The new `checkPath(path)` returns the same list, for a test of a workflow that has no app yet:

  ```ts
  expect(checkPath(claimPath)).toEqual([]);
  ```

  A name that Pathwrite does not use, such as `canMoveNxt`, is a warning in the console.

  **Behaviour change:** a path that has one of these mistakes, and ran in spite of it, stops with an error. That never costs a user their draft: `restoreOrStart()` checks before it reads the store.

- fbe1f9c: **A saved draft opens on the right step after the workflow has changed.** A draft recorded its position as a number, so adding or removing an earlier step opened it on a different step, and could take the user past one they had not finished. It now records the step's `id`. If that step has been removed, the user goes back to the nearest one before it that they had visited, with their answers kept. If the removed step had a sub-path open, the sub-path is closed with a console warning.

  **Breaking change:** in `SerializedPathState`, `currentStepId` and `earlierStepIds` replace `currentStepIndex`, and `version` is `2`. Drafts saved by earlier versions are not restored: `restoreOrStart()` reports them through `onRestoreError`, deletes them and starts fresh.

### Patch Changes

- Updated dependencies [ffa3b37]
- Updated dependencies [fbe1f9c]
  - @daltonr/pathwrite-core@0.21.0

## 0.20.0

### Minor Changes

- 536df9b: **A finished sub-path is now announced with `stateChanged`, followed by `resumed`.** It used to send `resumed` alone, so a listener that followed only `stateChanged` was left showing the sub-path, with a navigation still in progress. Now, while a path is active, every change arrives as a `stateChanged`.

  - The `cause` is what finished the sub-path, usually `"next"`. `"complete"` still means the whole path.
  - `resumed` is unchanged. Keep using it to find out which sub-path finished.

  **Behaviour change:** a listener that does the same work for `stateChanged` and `resumed` now does it twice when a sub-path finishes. Handle `stateChanged` alone. `matchesStrategy()` no longer matches `resumed` for `"onEveryChange"` and `"onNext"`; it matches the new `stateChanged` instead, so a finished sub-path is still saved once.

  One small difference in saving: with `"onNext"`, opening a sub-path whose steps are all skipped no longer saves, because the user has not moved. What its `onSubPathComplete` returned is saved with the next move.

### Patch Changes

- Updated dependencies [536df9b]
  - @daltonr/pathwrite-core@0.20.0

## 0.19.0

### Minor Changes

- d706cdf: **A brief outage no longer costs the user their saved progress.** When the store could not be read, `restoreOrStart()` started a new path, which then saved over the record it had failed to load. The new `onLoadFailed` option decides instead, and can ask the user first: return `"retry"` to load again, or `"startFresh"` to start a new path, which loses anything saved earlier under that key.

  **Behaviour change:** without `onLoadFailed`, `restoreOrStart()` now rejects when the store could not be read, and leaves whatever is stored alone. Add the option, or catch the error and show a message. `onRestoreError` is no longer called in this case. It is still called for a record that was read but is unusable, which is deleted as before.

  **A draft saved by a newer version of Pathwrite is no longer deleted**, for example after a release is rolled back. It is handled like a store that could not be read: `onLoadFailed` is called with the new `NewerStateError`, or `restoreOrStart()` rejects with it.

- 6fe2924: **A path can list the sub-paths it opens, in the new `subPaths` option.** Saved state holds only the name of an open sub-path, so its definition has to be found again when the path is reopened.

  ```ts
  const detailsPath = { id: "details", subPaths: [addProductPath], steps: [/* ... */] };
  ```

  - `restoreOrStart()` and `PathEngine.fromState()` find listed sub-paths at any depth, so `pathDefinitions` is no longer needed for them. It still works.
  - **An open sub-path that cannot be found no longer costs the whole draft.** `restoreOrStart()` used to delete the record and start fresh. Now the user goes back to the step that opened the sub-path, and loses only what was entered in it. This also covers a sub-path that a release renamed or removed. **Behaviour change:** `onRestoreError` is not called for this; there is a console warning.
  - `restoreOrStart()` and shells with `restoreKey` warn in the console when a sub-path is opened that could not be reopened later.

  **A nested `PathShell` with `restoreKey` no longer loses everything because of a sub-path.** If the user moved the outer path on while a sub-path was open in the nested shell, or straight after finishing one, the nested shell was empty when they came back.

  - An open sub-path is now reopened as it was left, if it is listed in `subPaths`. If not, the user goes back to the step that opened it, with the rest of the nested form intact.
  - **Behaviour change:** while a sub-path is open, `data[restoreKey].data` stays the nested path's own data. Before, it was the sub-path's.

### Patch Changes

- a2b8667: **`flush()` during a restart no longer saves the finished path as resumable.** While a restarted path waited for an async `shouldSkip` on its first step, `flush()` could write back the path that had just been completed. A user who closed the tab then could come back to its last step and submit it a second time.
- 2c858f6: **`HttpStore`'s `timeoutMs` and `signal` now cover reading the response body.** They stopped applying once the headers arrived, so a server that stalled part way through its reply left `load()`, and so `restoreOrStart()`, waiting for ever.
- 8892af9: **A save made as the user leaves the page is less likely to be lost.** `HttpStore` sends its writes with `keepalive`, so the browser finishes them after the page has gone. Browsers allow this for up to 64 KB at a time; a larger state is sent as before.

  The guide now recommends calling `flush()` on `visibilitychange`, which also covers switching apps on a phone, where `beforeunload` often never fires.

- f0ef3b0: **A `StepChoice` whose `select` fails during a restore no longer costs the user their saved progress.** `PathEngine.fromState()` used to throw, for example because `select` read something that had not loaded yet, and `restoreOrStart()` then deleted the record and started fresh. The path is now restored, and the choice is tried again when it is next needed.

  If `select` still fails when the user presses Next, on a forward `goToStepChecked()`, or when a sub-path returns to that step, they stay on the step with `status: "error"`, and `retry()` tries again.

- Updated dependencies [8892af9]
- Updated dependencies [aa8a622]
- Updated dependencies [11470b7]
- Updated dependencies [175e425]
- Updated dependencies [d57cd6b]
- Updated dependencies [37a1f4f]
- Updated dependencies [6fe2924]
- Updated dependencies [e3606bc]
- Updated dependencies [c58307f]
- Updated dependencies [f0ef3b0]
- Updated dependencies [8892af9]
- Updated dependencies [14040ae]
- Updated dependencies [9811f06]
- Updated dependencies [482c687]
- Updated dependencies [c258cde]
  - @daltonr/pathwrite-core@0.19.0

## 0.18.0

### Patch Changes

- Updated dependencies [51e1b3a]
  - @daltonr/pathwrite-core@0.18.0

## 0.17.1

### Patch Changes

- Updated dependencies [18e8f04]
  - @daltonr/pathwrite-core@0.17.1

## 0.17.0

### Minor Changes

- 44935a0: **A top-level `cancel()` now deletes the saved record by default.** The observer ignored `cancelled`, so the next session resumed the path the user had cancelled, with everything they had entered, and that data stayed in storage. The new `cancelBehaviour` option controls it: `"discard"` (the default) deletes the record through the queue, so a save on the wire lands first and a path started straight afterwards is saved behind the delete; `"keep"` is the old behaviour. Cancelling a sub-path deletes nothing, and under `"onComplete"` a cancel leaves an earlier audit record in place.

  If your Cancel means "close for now" and users should resume where they left off, pass `cancelBehaviour: "keep"`.

- 09c00d5: **Under the `onComplete` strategy, `flush()` no longer saves mid-path state.** The strategy keeps an audit record of the finished path, "not to enable resumption", but `flush()` saved the current step as a resumable record under every strategy. If the audit write then failed (a 503, a dropped connection), that record stayed, the next session resumed the finished path, and pressing Next ran `onComplete` a second time. `flush()` under `onComplete` now only waits for queued writes; a failed audit write leaves nothing to resume, and is still reported through `onSaveError`.

  If you relied on `onComplete` plus `flush()` to let users resume a half-finished path, use `onNext` (or `onEveryChange`), which saves mid-path and deletes the record on completion.

### Patch Changes

- 8be7d0a: **The record written after a failed completion delete no longer keeps the user's data.** When a path completes, the observer deletes its saved record so the user's data does not stay in storage. If that delete failed, the record written in its place (marked `completed`, so `restoreOrStart` starts fresh) carried the path's full final data, which is what the delete was there to remove. It now carries empty `data` and an empty `pathStack`; `restoreOrStart` never read them.
- Updated dependencies [30f43f8]
- Updated dependencies [ec0b6ea]
- Updated dependencies [86864cf]
  - @daltonr/pathwrite-core@0.17.0

## 0.16.3

### Patch Changes

- 29b7cd2: **`flush()` writes again after a failed save.** A save that failed (a 503, a dropped connection) was counted as saved, so the next `flush()` (the one an app runs on `beforeunload`) wrote nothing. The store stayed a step behind the engine, and the user lost that step on reload. A failed save now leaves its state marked unsaved, so the next `flush()` or strategy event writes it.
- 294dd81: **A finished path is no longer resumed, and submitted twice, under the `onComplete` strategy.** The audit record written on completion bypassed the queue that orders every other store operation. A `flush()` still in flight when the path completed (from a `visibilitychange` handler or an unmount) landed after the audit record and overwrote it with the final step as `idle`, so the next session resumed there and pressing Next ran `onComplete` a second time. The audit record now waits its turn behind earlier writes, and `flush()` after completion writes nothing.
- e974622: **A save requested before a path completed no longer runs after it.** With `completionBehaviour: "reset"`, a save still waiting in the queue when the path completed sat ahead of the completion delete, and the new session's save request was merged into it. It wrote the new session, then the delete wiped it, and nothing saved the new session again. With the path finished it also wrote the finished path once more after `completed`. A save now runs only if no completion happened since it was requested; later requests queue behind the delete.
  - @daltonr/pathwrite-core@0.16.3

## 0.16.2

### Patch Changes

- @daltonr/pathwrite-core@0.16.2

## 0.16.1

### Patch Changes

- Updated dependencies [bc41fd9]
  - @daltonr/pathwrite-core@0.16.1

## 0.16.0

### Minor Changes

- 71d2265: **Breaking: the snapshot describes only committed state, and a navigation in flight is described by `snapshot.pending`.**

  The engine had two meanings of "current", and during a navigation they disagreed. Events reported the old step until the new one was entered, while `engine.snapshot()` pulled mid-flight returned the new step before its `onEnter` had patched the data. Anything that read the snapshot during a navigation could see a step that was never committed, including adapters re-seeding from the engine, `restoreKey` saving and persistence observers. A failed `onEnter` also left the user on the new step with the old step's `onLeave` patch applied.

  Every navigation now runs against a draft and commits all at once: the new position, the skipped steps and every hook's patch appear in a single event. A pulled snapshot always equals the last one emitted. If a guard or hook throws, nothing is committed.

  **What changes**

  - **`status` holds only settled states:** `"idle" | "completed" | "error"`. `"validating"`, `"leaving"`, `"entering"` and `"completing"` are no longer statuses.
  - **New `snapshot.pending`:** `{ action, phase } | null`. `action` is the navigation in flight (`"start"`, `"startSubPath"`, `"next"`, `"previous"`, `"goToStep"`, `"goToStepChecked"` or `"cancel"`), and `phase` is the stage it has reached (`"validating"`, `"leaving"`, `"entering"` or `"completing"`). Each phase change still emits `stateChanged`.
  - **The old step stays on screen until the new one is ready.** During an async `onEnter`, the shell keeps rendering the step being left, with `pending` set, instead of rendering the new step before its data has loaded. To show a skeleton instead, have the step component load its own data after it mounts.
  - **A failed navigation commits nothing.** The user stays on the step they were on, and no hook's patch is applied. `snapshot.error` gains `action`, the navigation that failed. One exception is the root `start()` / `restart()`. It has no earlier step to keep showing, so it commits the first step at once, with `pending: { action: "start", phase: "entering" }`, and a failed first `onEnter` leaves that step showing the error. A `startSubPath()` whose first `onEnter` fails never pushes the sub-path.
  - **`retry()` re-issues the whole navigation**, guard and `onLeave` included, rather than re-running only the phase that failed. **Hooks may therefore run more than once for one navigation, so make side-effecting hooks idempotent.** A POST in `onLeave` runs again if the next step's `onEnter` fails and the user retries. A hook that only returns a patch is unaffected, because patches are applied only at the commit.
  - **A retry's commit carries the original action's cause.** The phase events of a retry, and a repeat failure, have cause `"retry"`. The commit has `"next"`, `"cancel"` and so on, because that is the move that happened.
  - **`setData()` is allowed while a navigation is pending.** It updates committed data straight away. At the commit, a key that one of the navigation's hooks patched wins over a value typed in the meantime.
  - **New `engine.settled()`** resolves with the snapshot once `pending` is `null`, for tests, server rendering and persistence.
  - **`ErrorPhase` is renamed `PendingPhase`**, with no alias. `errorPhaseMessage()` takes a `PendingPhase`.
  - **Persistence:** `matchesStrategy` treats a `stateChanged` as settled only when `pending` is `null`, and `exportState()` reads committed state only. States saved by older versions with a transient `_status` still restore, as `"idle"`. The serialized format is unchanged.
  - **Shells:** every `PathShell` disables its buttons and shows `loadingLabel` while `pending !== null`.

  **Fixed:** with the `onNext` persistence strategy, a `next()` that failed and then succeeded on retry is now saved at the step the user landed on. Before this, a restore could put the user back a step.

  **To migrate**

  - Replace `snapshot.status !== "idle"` used as a busy check with `snapshot.pending !== null`.
  - Replace `snapshot.status === "validating"` (or `"entering"`, `"leaving"`, `"completing"`) with `snapshot.pending?.phase === "validating"` (and so on).
  - Rename `ErrorPhase` to `PendingPhase`.
  - Make side-effecting hooks safe to repeat: use upserts or idempotency keys, or record the result in data and skip the call when it is already there.
  - If a step showed a loading skeleton while its `onEnter` ran, either accept that the previous step stays visible until the data arrives, or move the load into the step component.
  - In tests, `await engine.settled()` waits for a navigation to finish.

### Patch Changes

- Updated dependencies [71d2265]
- Updated dependencies [d102ca0]
  - @daltonr/pathwrite-core@0.16.0

## 0.15.0

### Minor Changes

- 0a0ada2: **Failure-path fixes, each written against an invariant test that fails without it.** Half of these were introduced by the previous round of review fixes, because those were validated against the finding they addressed rather than the guarantees they touched. The new suites (`packages/core/test/error-paths.properties.test.ts`, `packages/store/test/persistence.invariants.test.ts`) assert the guarantees instead, so a future fix that breaks one is caught.

  **Engine**

  - `snapshot()` can no longer throw. A `StepChoice` whose `select` threw or returned an unknown id left the choice unresolved, and every later `snapshot()` threw — including the one the engine's own error handler takes, which wedged it in `entering` and took the host application's render down with it. Snapshot-time resolution now degrades to a renderable placeholder; navigation still resolves strictly.
  - **Behaviour change:** an unknown `select` id no longer rejects `start()`. It is reported through the normal error model instead: status `"error"`, the diagnostic on `snapshot().error`, and a working `retry()`. The old rejection was a side effect of the bug above, and surfaced as an unhandled rejection in adapters that do not await `start()`.
  - `blockingError` no longer outlives the step that set it. A guard's reason survived into the completed snapshot, and leaked out of a sub-path into a parent that never blocked, where shells render it under the step body as an error about a screen the user has already left.
  - `previous()` on the first step of a top-level path is a true no-op again. It cleared the pending error and retry before reaching its own no-op check, so a call that navigated nowhere silently discarded the "Try again" the shell was offering, emitting no event: the panel stayed on screen with a dead button.

  **Persistence**

  - **A transient store failure no longer destroys saved progress.** `restoreOrStart` wrapped `load` and restore in one `catch` and deleted the record on any error, so a 503 during a deploy, an expired token or a dropped mobile connection erased work the user had done. Reading and validating are now separate: a record that was read and is unusable is still cleared, and a store that could not be reached is left alone.
  - New `UnusableStateError`, exported. `PathStore.load` throwing is otherwise ambiguous between "the backend is down" and "the stored bytes are garbage". The built-in stores throw it for an unparseable or malformed record; `restoreOrStart` deletes only for it, and for a bare `SyntaxError` so custom stores that simply let `JSON.parse` throw keep working.
  - Nothing is written after a path completes. The completion delete left the debounce timer armed and the dirty flag set, so a pending save or a `flush()` from a `beforeunload` handler re-created the record of a finished path, keeping whatever the user typed in storage indefinitely.
  - If the completion delete fails, a `completed` tombstone is written instead. Without it the last pre-completion record survived on the final step with status `"idle"`, so a returning user was resumed there and pressing Next ran `onComplete` a second time and submitted twice.

  **Serialization coverage.** `packages/core/test/serialization.properties.test.ts` adds generated coverage for export and restore, which previously had 86 example-based assertions and no properties: a round trip reproduces every observable field of the snapshot, a restored engine still restarts, exporting a restored engine reproduces the record, and no input at all — including hand-edited or truncated records — yields an engine that cannot navigate. These pass against the current engine; they exist so the next change to the format cannot quietly break it. The generated states reach sub-path stacks four deep, which the first draft of the suite silently never reached.

  `@daltonr/pathwrite-store` now type-checks against the ES2022 lib, matching every other package and the repo's `target`.

### Patch Changes

- Updated dependencies [0a0ada2]
  - @daltonr/pathwrite-core@0.15.0

## 0.14.1

### Patch Changes

- **`@daltonr/pathwrite-store` can now be loaded by Node, webpack and Next.js.** Its entry re-exported `./local-store` and `./async-store` without file extensions. The package declares `"type": "module"`, so Node rejected it with `ERR_MODULE_NOT_FOUND`, webpack refused it as not fully specified, and TypeScript under `node16`/`nodenext` raised TS2835. Vite and esbuild resolve extensionless paths, which is why every storage demo passed. This shipped in every release since 0.9.0. The same defect in `@daltonr/pathwrite-angular`, whose shell imported `./index`, is fixed too.

  `@daltonr/pathwrite-store` also gains the `clean` and `prepublishOnly` scripts every other package has, so a single-package hotfix publish rebuilds instead of shipping a stale `dist`, and now ships `src` so the source maps in `dist` resolve for consumers.

  `LICENSE` is now present in `@daltonr/pathwrite-store`, `@daltonr/pathwrite-solid` and `@daltonr/pathwrite-react-native`. All three listed it in `files` but the file did not exist, so it was absent from the published tarballs.
  - @daltonr/pathwrite-core@0.14.1

## 0.14.0

### Minor Changes

- 41055d4: **The engine is generic over its data.** `PathEngine<TData>` types `start`'s definition and initial data, `setData`'s key and value, `snapshot().data`, the events passed to `subscribe`, the observers in `PathEngineOptions<TData>` and `PathEngine.fromState<TData>()`. Every adapter's `usePath<TData>()` (Angular's `PathFacade<TData>`) creates a typed engine, its `start` takes a `PathDefinition<TData>`, and `@daltonr/pathwrite-store`'s `restoreOrStart<TData>()` returns a `PathEngine<TData>`. The default type parameter keeps the previous loose surface, so untyped code compiles unchanged, and `PathDefinition<any>` is gone from every public signature: where a surface must accept a definition over any data (shell `path` props, `startSubPath`) it takes plain `PathDefinition`.

  Step and path hooks (`onEnter`, `canMoveNext`, `select`, `onComplete`, …) are now declared with method syntax, which is what lets a `PathDefinition<Typed>` flow into those untyped positions. Object literals are unaffected. Prefer a `type` alias for your data: an `interface` that extends `PathData` carries a string index signature, so `setData` accepts any key on it (values for known keys are still checked).

  **Step choices: one id in every hook.** Inside a `StepChoice`, `onLeave`, `canMoveNext` and `canMovePrevious` on the selected inner step received the inner step's id as `ctx.stepId` and, because the visit history is keyed by the choice, an `isFirstEntry` that was always `true`. They now get the choice's own id like every other hook and the snapshot (`formId` still names the inner step), and a correct `isFirstEntry`. A guard on an inner step that compared `ctx.stepId` to the inner id needs to compare to the choice's id instead.

  Type-level changes that may need a one-line edit: `errorPhaseMessage()` takes an `ErrorPhase` rather than any string; `PathStore` and observer types are unchanged.

  **Svelte `PathShell` (breaking):** step components are passed as a `steps` record (`<PathShell steps={{ personalInfo: PersonalInfoStep }} />`) instead of loose props keyed by step id, matching the React and Solid shells. The props no longer carry an index signature, so misspelled props are now type errors, and `onevent` is typed `(event: PathEvent) => void`.

  Also in this release: the Svelte store holds the snapshot in `$state.raw` (no deep proxy per snapshot); the Angular shell memoises its field-error, warning and step rows per snapshot and tracks them by key, so unchanged rows keep their DOM nodes across change detection.

### Patch Changes

- Updated dependencies [41055d4]
  - @daltonr/pathwrite-core@0.14.0

## 0.13.1

### Patch Changes

- Documentation only — no code changes. The README quick starts now compile as written: core's data type extends `PathData` (the example failed to type-check before), Solid's and Vue's step components import the shared data type instead of referring to one declared in another file, React Native imports only what it uses, the React / React Native examples drop null guards the non-null context snapshot no longer needs, and Svelte's completion callback parameter is typed.
- Updated dependencies
  - @daltonr/pathwrite-core@0.13.1

## 0.13.0

### Patch Changes

- ca1eba7: Engine fixes for findings C1–C9 of the September 2026 review and all of its core "from reading" bugs (`previous()` guard status; `stateChanged` cause on completion failures and retries; `suspend()`, `validate()` and `goToStep` edge cases; `start()`/`restart()` during an in-flight navigation; fuller `exportState()`), plus the store's `restoreOrStart` now marking the engine as persisted.

  **Bug fixes**

  - `retry()` after a throwing `onSubPathComplete` re-runs the hook and resumes the parent instead of completing the parent path. The `resumed` event now carries a settled (`idle`) snapshot.
  - `PathEngine.fromState()` records the root path and its initial data, so `restart()` and `completionBehaviour: "reset"` work on a restored engine. `exportState()` now includes `initialData` (optional; older states fall back to `{}`).
  - `fromState()` normalises any mid-flight `_status` (`entering`, `validating`, `leaving`, `completing`, `error`) to `idle` so a restored engine can navigate; `completed` is preserved. Out-of-range `currentStepIndex` values are clamped and a missing `pathStack` is tolerated.
  - Async `canMoveNext` / `canMovePrevious` / `fieldErrors` functions are invoked once by `snapshot()` to detect that they are async, then skipped, and warned about once — not on every `setData`.
  - `hasAttemptedNext` is scoped to the path instance. A fresh launch of a sub-path starts clean, and a parent and sub-path whose steps share an id no longer see each other's attempts.
  - `previous()` runs `canMovePrevious` under status `"validating"` and only moves to `"leaving"` for `onLeave`, matching the documented `PathStatus` contract and `next()`. It now emits `validating → leaving → idle` (one more `stateChanged` than before).
  - A subscriber that throws no longer aborts the emit loop or unwinds into the navigation that emitted the event (which left the engine stuck in a busy status). The error is reported via `console.error` and the remaining subscribers still receive the event.
  - Completing a path whose trailing step(s) were skipped leaves the completed / error snapshot on the last _visible_ step instead of the skipped one.
  - `stateChanged.cause` now identifies the method that actually triggered the event: a completion failure reached from `start()` (all steps skipped) reports `"start"` instead of `"next"`, and every `retry()` emits `"retry"` instead of replaying the original cause.
  - `suspend()` only acts on a settled engine (`idle` or `error`). Called mid-navigation it no longer resets the status and lets the in-flight navigation land on a "suspended" engine; called after completion it no longer lets a later `next()` run `onComplete` again.
  - `start()` and `restart()` are safe to call while a hook or guard of the old path is still running. The abandoned navigation used to resume against the new path — re-running `onEnter` on its first step, emitting a stray `stateChanged`, applying a stale patch or error, or completing / resuming the old path after the restart. It now exits without touching the engine.
  - `goToStep` / `goToStepChecked` to a step an earlier navigation had resolved as skipped now clears it from the skip cache, so the snapshot lists it as current instead of reporting a `stepIndex` that pointed at a different step.
  - `validate()` also works while the status is `"error"`, so an outer shell whose Next just failed can still reveal the inner tabs' errors. The error and its retry are left untouched.
  - `exportState()` now includes `attemptedStepIds` and `skippedStepIds` (active path and each stack entry), `hasValidated` and `blockingError`. After a restore, `hasAttemptedNext`, `blockingError`, `stepCount` and `progress` are right immediately instead of after the first navigation. All new fields are optional; states saved by earlier versions still load (still `version: 1`).
  - `@daltonr/pathwrite-store`: `restoreOrStart` constructs the engine with `hasPersistence: true` on both the fresh-start and restore branches, so `snapshot.hasPersistence` is true whenever a store is attached that way and shells can show their "your progress is saved" escalation copy.

  - `setData()` and hook patches store every key as an own property. A key of `"__proto__"` (possible from user-supplied field names or parsed JSON) used to re-parent the data object instead of storing the value, which then vanished from every snapshot and export.

  - `matchesStrategy("onNext", …)` (and so the store's default `persistence` strategy) now also matches the return from a sub-path: the `resumed` event on completion and the settled `stateChanged` with cause `"cancel"` on cancel. Completing a sub-path emits no `stateChanged`, so the last save was still _inside_ the sub-path and a restore dropped the user back into a finished flow.

  - `GuardResult` is now `boolean | { allowed: boolean; reason?: string | null }`. It was declared as `true | { allowed: false; reason?: string }`, so a guard returning a plain boolean — which the engine has always accepted at runtime and which the demos and docs use — failed to type-check in user code. `{ allowed: true }` is accepted too.

  **Behaviour changes** (bug fixes, but observable)

  - `start()` on an engine with an active path now **replaces** it, as documented, instead of nesting it as a sub-path. Code that relied on `start()` to nest should call `startSubPath()`. `start()` during an in-flight hook now proceeds (like `restart()`) rather than being silently dropped.
  - `goToStep()` to the step the path is already on no longer runs `onLeave` / `onEnter` or re-snapshots the step's entry data (so `resetStep()` still reverts edits made before the call); it behaves like `goToStepChecked()` did. With `{ validateOnLeave: true }` both still mark the step attempted and emit `stateChanged`.
  - `previous()`, `goToStep()`, `goToStepChecked()` and a sub-path `cancel()` now use the same error / retry model as `next()`: when a hook or guard fails they **resolve**, set `snapshot.error` with the failing phase, move to status `"error"` and store a `retry()`. They no longer reject. Programmer errors (unknown step id, no active path) still throw.

- 141af41: `persistence()` now returns a `PersistenceObserver` with `flush()` and `dispose()`. `flush()` saves immediately — cancelling a pending debounce window — and resolves once every queued store operation has landed, for `beforeunload` / unmount handling; with the `"manual"` strategy it is the on-demand save. `dispose()` cancels a pending debounce window and ignores later events, so a timer never outlives the host component. `HttpStore.load()` returns `null` for a `204 No Content` or an empty body instead of throwing, and rejects with a clear message (through `onError`) when the body is not JSON or the JSON is not a `SerializedPathState`, instead of handing arbitrary data to `fromState()`.
- d0383bf: `HttpStore` no longer drops headers given as a `Headers` instance or as an array of `[name, value]` tuples. The `headers` option is typed `HeadersInit`, but the store spread it into an object literal — which yields nothing for those two forms — so an `Authorization` header supplied that way never reached the request. Headers are now merged through `Headers`, so every `HeadersInit` form works, and user headers override the store's defaults as a plain object always could. Requests now carry a `Headers` object rather than a plain object; a custom `fetch` receives that in `init.headers`.
- 13bf181: `HttpStore` accepts `credentials` (sent on every request), `signal` (an `AbortSignal` that cancels every request when aborted) and `timeoutMs` (aborts any single request that runs longer). A timed-out or aborted request rejects and is reported through `onError` like any other failure; the timeout timer is cleared when the request settles.
- bb6a685: `persistence()` no longer drops state that changes while a save is in flight. A save request that arrived while one was already on the wire returned the in-flight promise and never re-ran, so with a slow store two quick `next()` calls saved only the first position. A mid-flight request now marks the observer dirty, and one follow-up save of the engine's latest state runs as soon as the in-flight one settles (success or failure); several mid-flight requests collapse into that single follow-up.
- 8850f46: The `"onComplete"` strategy now writes a valid audit record — the engine's real exported state (or, for `completionBehaviour: "dismiss"`, one synthesised from the event) with the final `data` and `_status: "completed"` — instead of a hand-built record with `currentStepIndex: -1`. `restoreOrStart` treats any saved state whose status is `"completed"` (or whose index is negative, as older records were) as a finished path: it starts fresh with `restored: false` and leaves the record in place. Previously the next load either crashed inside `fromState` or, after the index clamping fix, resumed the finished path on step 1 with the submitted data.
- aafa325: `restoreOrStart` no longer rejects when saved state cannot be used. A failing `store.load` (corrupt JSON, network), an unsupported `version`, or a path id no longer present in `pathDefinitions` (a renamed path) used to reject the whole call, leaving the app unable to start until storage was cleared by hand. The error is now reported through the new `onRestoreError` option (or `console.warn` when absent), the record is deleted on a best-effort basis, and the path starts fresh with `restored: false`.
- cb5d323: `persistence()` runs its store operations for a key strictly one at a time, in request order. The delete issued on completion was fire-and-forget, so with `completionBehaviour: "reset"` (which restarts and saves immediately) a slow DELETE could land after the new session's PUT and wipe it. The delete is now queued behind any in-flight save and ahead of any later one. The in-flight re-save from the previous fix is part of the same queue: a save requested while one is on the wire runs afterwards with the latest state, and several such requests collapse into one.
- Updated dependencies [ca1eba7]
  - @daltonr/pathwrite-core@0.13.0

## 0.12.0

### Minor Changes

- Updated for `@daltonr/pathwrite-core@0.12.0` — `completionBehaviour`, per-step `hasAttemptedNext`, and `validateOnLeave`. No store-specific API changes.

### Patch Changes

- Updated dependencies [431a268]
  - @daltonr/pathwrite-core@0.12.0

## 0.11.0

### Patch Changes

- @daltonr/pathwrite-core@0.11.0

## 0.10.1

### Patch Changes

- Merge defineServices and ServiceUnavailableError into core. Fix camelCase fallback for hyphenated step IDs in Svelte PathShell. Update all package READMEs and documentation.
- Updated dependencies
  - @daltonr/pathwrite-core@0.10.1

## 0.9.0

### Minor Changes

- New `@daltonr/pathwrite-store` package replaces `@daltonr/pathwrite-store-http`.

  - Adds `AsyncStorageStore` for React Native local persistence — pass any async key-value adapter (`@react-native-async-storage/async-storage` works directly)
  - Renames `httpPersistence` → `persistence` (works with any `PathStore`, not just HTTP)
  - Angular `PathShellComponent`: adds `[engine]` input for externally managed engines; renames outputs `complete`, `cancel`, `event` (breaking)
  - React Native `PathShell`: numbered step dots with titles in progress header; adds `disableBodyScroll` prop
  - React adapter: adds `useField` binding helper
  - Svelte adapter: fixes `PathShell` step rendering and import path

### Patch Changes

- Updated dependencies
  - @daltonr/pathwrite-core@0.9.0
