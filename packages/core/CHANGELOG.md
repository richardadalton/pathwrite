# @daltonr/pathwrite-core

## 0.22.0

### Minor Changes

- dc56992: **A shell's `labels` can follow the open path.** Pass a function of the snapshot to use other texts in a sub-path or on one step, such as "Save" on a sub-path's last button:

  ```tsx
  labels={(snapshot) => (snapshot && snapshot.nestingLevel > 0 ? { next: "Save", cancel: "Close" } : {})}
  ```

  The adapters also export the types `StepChoice`, `StepSummary` and the new `ShellLabelsProp`.

- dc56992: **`snapshot.parents` lists every path that is waiting for the open one.** With sub-paths two or more deep, the snapshot described the innermost path and the root, and nothing in between. Use it to show where the user is, such as "Risk controls › Price limit › Add a document".

### Patch Changes

- a1b2dbf: **Jest can find the packages.** An app that tests with Jest got "Cannot find module '@daltonr/pathwrite-core'", because the packages named an entry point only for `import`. They now have a default one too. The packages are ES modules, so Jest also has to compile them: add `@daltonr` to the exceptions in `transformIgnorePatterns`.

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

## 0.20.0

### Minor Changes

- 536df9b: **A finished sub-path is now announced with `stateChanged`, followed by `resumed`.** It used to send `resumed` alone, so a listener that followed only `stateChanged` was left showing the sub-path, with a navigation still in progress. Now, while a path is active, every change arrives as a `stateChanged`.

  - The `cause` is what finished the sub-path, usually `"next"`. `"complete"` still means the whole path.
  - `resumed` is unchanged. Keep using it to find out which sub-path finished.

  **Behaviour change:** a listener that does the same work for `stateChanged` and `resumed` now does it twice when a sub-path finishes. Handle `stateChanged` alone. `matchesStrategy()` no longer matches `resumed` for `"onEveryChange"` and `"onNext"`; it matches the new `stateChanged` instead, so a finished sub-path is still saved once.

  One small difference in saving: with `"onNext"`, opening a sub-path whose steps are all skipped no longer saves, because the user has not moved. What its `onSubPathComplete` returned is saved with the next move.

## 0.19.0

### Minor Changes

- 8892af9: **`isLastStep` is about the active path, like `isFirstStep`, `stepIndex` and `stepCount`.** It was always `false` in a sub-path. **Behaviour change:** a footer of your own that says "Submit" on the last step should now check `nestingLevel === 0` too. The shells do.

  - `startSubPath()` after a failed navigation clears the error and goes ahead, as every other navigation does. It did nothing.
  - `suspend()` does nothing when there is no path. It emitted `suspended` with an empty `pathId`.

- aa8a622: **Back no longer cancels the path when every earlier step is skipped.** `previous()` used to cancel a top-level path in that case, without asking the path's `confirmCancel` question, and with it went the saved record. Now the user stays on the current step with their data. That step becomes the first one (`snapshot.isFirstStep`), so the shells stop showing Back. As with any Back, the step's `canMovePrevious` and `onLeave` run first. In a sub-path, Back still returns to the parent.

  If you relied on this to close the path, call `cancel()` instead.

- 11470b7: **A `fieldErrors` that throws no longer lets the user past the step.** On a step with no `canMoveNext`, `next()` and a forward `goToStepChecked()` now fail as they do when `canMoveNext` throws: the user stays on the step, `snapshot.status` is `"error"`, and `retry()` checks again. Before, the crash was read as "no errors" and the user moved on, with only a console warning.

  **Behaviour change:** an async `fieldErrors`, which was never supported, now fails Next in the same way instead of being ignored. Make it synchronous, or move the check to `canMoveNext`, which can be async. Snapshots are unchanged: they still report `{}` and warn. The warning about a `fieldWarnings` that throws or is async now names it, instead of blaming `fieldErrors`.

- 175e425: **Two parts of the public types that were never used are gone.** Nothing changes when the code runs.

  - `StateChangeCause` no longer includes `"restart"`, which was never sent: `restart()` reports `"start"`. If you compared `event.cause` with `"restart"`, that check never matched, and TypeScript now reports it as an error. A restart gives the path a new `snapshot.runId`, if you need to notice one.
  - `SerializedPathState` no longer has a top-level `subPathMeta`, which was never written. The one inside each `pathStack` entry, which holds a sub-path's `meta`, is still saved and restored.

- d57cd6b: **`goToStepChecked()` now throws when the step id does not exist, as `goToStep()` does.** Before, it returned a rejected promise.

  **Behaviour change:** `await` inside `try` / `catch` works as before. If you handled this with `.catch()` on the returned promise, use `try` / `catch`, or check the id first.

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

- c58307f: **`onComplete` can refuse a submission.** Return `{ allowed: false, reason }`, as from `canMoveNext`, when the server's answer is no. The user stays on the last step, sees the reason, and can go back and correct it. Before, the only way was to throw, which offers "Try again" and no way back. Keep throwing when the submission did not get through.

  TypeScript already rejected other return values. In JavaScript, an `onComplete` that returns `false`, or an object with `allowed: false`, now stops the path from completing.

  **The error panel no longer offers "Save and come back later".** The button saved nothing, and it was offered even when saving was failing, so a user could close the page and lose their work. The panel now always offers "Try again".

  **Behaviour change:** if your app closed its wizard on the `suspended` event from that button, add a button of your own that calls `suspend()`. The CSS class `pw-shell__btn--suspend` is gone. `snapshot.hasPersistence` is unchanged, but says only that saving is set up. To tell the user whether their work is safe, use `persistence()`'s `onSaveSuccess` and `onSaveError`.

- 8892af9: **Answers cached by `defineServices` can expire.** Set `maxAgeMs` on a method to limit how long an answer is used, in memory and in `storage`. `services.clear(method, ...args)` forgets one answer at once. Before, an answer in `storage` was used for ever.

  `clear` is now a reserved name, like `prefetch`. Answers are stored in a new format, so those stored by an earlier version are asked for again.

- 14040ae: **The web shells no longer lose keyboard focus.** The footer's buttons are disabled during every navigation, and a browser takes focus from a disabled button. So after each press of Next, Previous or Try again, focus was nowhere: the next Tab often left the shell, and a screen reader said nothing about the new step.

  - After a move, focus goes to the new step's container, which is labelled with the step's title. The next Tab reaches its first field.
  - After a refusal, focus goes back to the button that was pressed. After a failure, it goes to "Try again".
  - A step that focuses a field of its own as it mounts still does. Focus elsewhere on the page is not taken, and nothing moves when the shell first appears.

  **Markup change:** a step's `.pw-shell__body` now has `role="group"`, and an `aria-label` if the step has a title. If you do not use the supplied stylesheet, add `.pw-shell__body:focus { outline: none; }`.

  For a shell of your own on the web, core exports `createFocusKeeper()`.

- 9811f06: **Every text a shell writes itself can now be changed, through one `labels` prop.** Before, only the buttons could be renamed. The empty state, the completion and error panels, the names in the validation summary and what React Native reads out were always in English.

  ```tsx
  <PathShell path={path} steps={steps} labels={{ next: "Weiter", retry: "Erneut versuchen" }} />
  ```

  Texts you leave out stay in English. The type is `ShellLabels`, exported by every adapter. Core exports `shellLabels()`, which fills in the defaults, for a shell of your own.

  **Breaking:** `labels` replaces the seven separate props. `backLabel`, `nextLabel`, `completeLabel`, `loadingLabel`, `cancelLabel`, `keepLabel` and `discardLabel` are now `labels.back`, `labels.next`, `labels.complete`, `labels.loading`, `labels.cancel`, `labels.keep` and `labels.discard`.

### Patch Changes

- 37a1f4f: **`snapshot.isDirty` is no longer always true once a field holds `NaN`,** as an empty number input often does.
- e3606bc: **A nested `PathShell` with `restoreKey` no longer makes the outer path look edited.** The outer `snapshot.isDirty` was `true` as soon as the nested shell appeared, so an app that warns about unsaved changes warned about nothing. It is now `true` only when the nested data has changed, or while a sub-path is open in the nested shell. Moving between tabs does not count.

  `resetStep()` on the outer step now puts back the state the nested shell started with, where it used to remove it.

  Also fixed: what a user typed while a path's _first_ step was still loading was treated as an edit of that step. It now counts as part of what the step was entered with, as it already did for every other step.

- f0ef3b0: **A `StepChoice` whose `select` fails during a restore no longer costs the user their saved progress.** `PathEngine.fromState()` used to throw, for example because `select` read something that had not loaded yet, and `restoreOrStart()` then deleted the record and started fresh. The path is now restored, and the choice is tried again when it is next needed.

  If `select` still fails when the user presses Next, on a forward `goToStepChecked()`, or when a sub-path returns to that step, they stay on the step with `status: "error"`, and `retry()` tries again.

- 482c687: **A `shouldSkip` that fails while a path is starting is now reported like any other failure.** The step it belongs to is shown with `status: "error"` and `snapshot.error`, so `PathShell` shows its error panel, and `retry()` looks for the first step again. Before, that step was shown as if nothing had gone wrong, its `onEnter` never ran and `retry()` did nothing.

  **Behaviour change:** in this case the promise from `start()` or `restart()` now resolves instead of rejecting, as it already did when the first step's `onEnter` failed. If you caught that rejection, check `snapshot.error` instead. `restoreOrStart()` likewise resolves with an engine in the error state.

- c258cde: **`snapshot.stepEnteredAt` is right while a path's first step is being entered.** It was `0` until the first `onEnter` finished, so `Date.now() - snapshot.stepEnteredAt` gave over 50 years.

## 0.18.0

### Minor Changes

- 51e1b3a: **A path can ask before it is cancelled.** Give its definition a `confirmCancel` question, such as `"Discard this application?"`, and the `PathShell` Cancel button asks it in place of the footer, with Keep and Discard buttons. A path without one is cancelled at once, as before. Sub-paths have their own question. See [Confirming a cancel](https://github.com/richardadalton/pathwrite/blob/main/docs/developer-guide/02-adapters.md#confirming-a-cancel).

  - New `PathShell` props: `confirm` asks through your own dialog instead of the panel; `keepLabel` and `discardLabel` name the panel's buttons.
  - A `cancel()` you call yourself, from a step, a custom footer or `usePath()`, still never asks. `confirmThenCancel(engine, confirm)`, exported from core and every adapter, cancels after asking the path's question.
  - `snapshot.runId` identifies one run of a path, and a "yes" applies only to the run it was asked about. `snapshot.confirmCancel` is the active path's question.
  - React Native: the shell now asks iOS to announce the question, and the error panel, which was silent on iOS before.

  **TypeScript:** `runId` is a required field of `PathSnapshot`. Code that builds a snapshot by hand, such as a test, must add one (`runId: 1` will do). Nothing changes at runtime.

## 0.17.1

### Patch Changes

- 18e8f04: What happens when calls overlap is now specified ([core API, "Overlapping calls"](https://github.com/richardadalton/pathwrite/blob/main/docs/reference/core-api.md#overlapping-calls)) and held by generated tests. The rules themselves are unchanged: a navigation made while another is in flight is dropped, `start()` and `restart()` supersede it, and `setData()` applies at once. These cases broke them, and are fixed:

  - A navigation abandoned by `start()` or `restart()` could still run a hook, such as the `onEnter` of the step it was heading for.
  - `start()` called by a subscriber while another `start()` was being announced ran both paths. The later call now wins.
  - `settled()` never resolved when `previous()` cancelled the path (every earlier step skipped) and `onCancel` rejected.
  - When a subscriber acted on the engine from inside an event, later subscribers got the events in the wrong order and could be left holding an old snapshot. **Events are now delivered in the order they happened**: those a subscriber causes arrive after every subscriber has had the current one, so after its own call returns rather than during it. `completed` and `suspended` can no longer arrive after the start of a path begun in answer to the event before them.
  - `resetStep()` discarded what the user typed while the step was still loading. It now keeps it, and the step no longer starts out dirty.
  - A guard or `fieldErrors` that read `engine.snapshot()` was called again from inside itself until the stack overflowed.
  - A completed path's snapshot could show an edit made while `onComplete` ran, though it was never submitted. It now shows the data `onComplete` was given, as the `completed` event always did. If `onComplete` fails, the edit is kept.

## 0.17.0

### Minor Changes

- 30f43f8: **`"retry"` is no longer a `StateChangeCause`.** A navigation re-run with `retry()` now carries the cause of the action that failed (`"next"`, `"previous"`, `"cancel"`, …) on every event it emits, not only on its commit. Nothing in Pathwrite read `"retry"`, and it once made the `onNext` persistence strategy miss the step a retried Next moved to. `snapshot.error.retryCount` still says how many times a navigation has been retried.

  If an observer checked `event.cause === "retry"`, check `event.snapshot.error?.retryCount` (or remember the last cause) instead; TypeScript reports the comparison as an error.

- ec0b6ea: **Breaking: `PathSnapshot.canMoveNext` is removed.** `next()` is the check: on a blocked step it does not navigate, marks the step attempted, and puts a guard's reason in `blockingError`. The field invited disabling Next, which hides why the user cannot move on, and reported `true` for every async guard. Filling it also ran each step's synchronous `canMoveNext` guard on every snapshot, so on every keystroke, and before `onEnter` on first entry; a guard now runs only when the user navigates.

  To migrate: a hint should read `fieldErrors` (or `blockingError` after an attempt); a test that walked a path "until `canMoveNext` is false" should call `next()` and check whether the step changed. `fieldErrors` still blocks `next()` when a step has no explicit guard. `snapshot.canMovePrevious` is unchanged.

- 86864cf: **Breaking: a nested shell with `restoreKey` stores only `{ data, serializedState }`.** The value under `data[restoreKey]` used to be the whole inner snapshot plus `serializedState`, which stored the inner data twice along with every derived field. It is now the inner path's data and the inner engine's `exportState()`, typed `RestoreKeyValue<TData>` (exported from core and every adapter). Read inner values from `data[restoreKey].data`, as before; anything that read another snapshot field there (`stepId`, `fieldErrors`, ...) no longer finds it.

  The shells no longer restore a value written by 0.12, which held no `serializedState`: that restore started the inner path and jumped to the stored step, replaying its hooks and losing its attempted and visited state. Such a value, like one whose state no longer fits the path definition, now starts the inner path afresh from `initialData`.

  The nested demos' completion screens read the stored value as if it were the inner data, so the laptop and permissions they showed were always empty; they now read `details.data`.

## 0.16.3

## 0.16.2

## 0.16.1

### Patch Changes

- bc41fd9: Two places where the engine changed its snapshot without announcing it. Both were found by the committed-snapshot invariants once the test generator learned to call `suspend()` and `restart()`.

  - **`suspend()` now emits `stateChanged`** (cause `"suspend"`) with the cleared snapshot, before the `suspended` event. It clears the error and sets `status` to `"idle"`, but used to emit only `suspended`, which carries no snapshot. So every adapter kept showing the error panel after the user chose "come back later".
  - **`start()` over an active path, and `restart()`, keep the current path on screen until the new first step is found.** They used to drop the old path straight away and then evaluate the first step's `shouldSkip`, which may be async. In between, `snapshot()` returned `null` with no event to say so, and an adapter that re-read the engine in that window showed an empty shell. Now the start is announced at once as pending (`pending: { action: "start", phase: "entering" }`) over the old path, as every other navigation is, and the new path replaces it when its first step is found. A first-ever `start()` is unchanged.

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

- d102ca0: Test output only, plus one message-prefix fix. The engine's `[Pathwrite] Step "…" has an async shouldSkip` warning now uses the lowercase `[pathwrite]` prefix every other message uses.

  The suite emitted roughly half a megabyte of stderr, nearly all of it from passing tests that exercise warning paths on purpose: async guards falling back to an optimistic default in a snapshot, guards that throw, a forced delete failure, `usePath()` called outside a Solid root, and a test asserting that `usePathContext()` throws outside a provider. A genuine failure looked exactly like all of it, which cost several interrupted releases.

  Output is now captured rather than muted. `captureExpectedConsole` silences the messages a suite provokes deliberately and fails the test on anything unlisted, so a file can be quiet without going deaf; it caught an unlisted warning the moment it was switched on. The two eligibility property tests assert their warning is still emitted, so the engine going silent would be a failure rather than an improvement.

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

## 0.14.1

### Patch Changes

- Version alignment only. All eight packages release together, and this one fixes packaging
  defects in `@daltonr/pathwrite-solid`, `@daltonr/pathwrite-store` and
  `@daltonr/pathwrite-angular`. The engine itself is unchanged from 0.14.0.

## 0.14.0

### Minor Changes

- 41055d4: **The engine is generic over its data.** `PathEngine<TData>` types `start`'s definition and initial data, `setData`'s key and value, `snapshot().data`, the events passed to `subscribe`, the observers in `PathEngineOptions<TData>` and `PathEngine.fromState<TData>()`. Every adapter's `usePath<TData>()` (Angular's `PathFacade<TData>`) creates a typed engine, its `start` takes a `PathDefinition<TData>`, and `@daltonr/pathwrite-store`'s `restoreOrStart<TData>()` returns a `PathEngine<TData>`. The default type parameter keeps the previous loose surface, so untyped code compiles unchanged, and `PathDefinition<any>` is gone from every public signature: where a surface must accept a definition over any data (shell `path` props, `startSubPath`) it takes plain `PathDefinition`.

  Step and path hooks (`onEnter`, `canMoveNext`, `select`, `onComplete`, …) are now declared with method syntax, which is what lets a `PathDefinition<Typed>` flow into those untyped positions. Object literals are unaffected. Prefer a `type` alias for your data: an `interface` that extends `PathData` carries a string index signature, so `setData` accepts any key on it (values for known keys are still checked).

  **Step choices: one id in every hook.** Inside a `StepChoice`, `onLeave`, `canMoveNext` and `canMovePrevious` on the selected inner step received the inner step's id as `ctx.stepId` and, because the visit history is keyed by the choice, an `isFirstEntry` that was always `true`. They now get the choice's own id like every other hook and the snapshot (`formId` still names the inner step), and a correct `isFirstEntry`. A guard on an inner step that compared `ctx.stepId` to the inner id needs to compare to the choice's id instead.

  Type-level changes that may need a one-line edit: `errorPhaseMessage()` takes an `ErrorPhase` rather than any string; `PathStore` and observer types are unchanged.

  **Svelte `PathShell` (breaking):** step components are passed as a `steps` record (`<PathShell steps={{ personalInfo: PersonalInfoStep }} />`) instead of loose props keyed by step id, matching the React and Solid shells. The props no longer carry an index signature, so misspelled props are now type errors, and `onevent` is typed `(event: PathEvent) => void`.

  Also in this release: the Svelte store holds the snapshot in `$state.raw` (no deep proxy per snapshot); the Angular shell memoises its field-error, warning and step rows per snapshot and tracks them by key, so unchanged rows keep their DOM nodes across change detection.

## 0.13.1

### Patch Changes

- Documentation only — no code changes. The README quick starts now compile as written: core's data type extends `PathData` (the example failed to type-check before), Solid's and Vue's step components import the shared data type instead of referring to one declared in another file, React Native imports only what it uses, the React / React Native examples drop null guards the non-null context snapshot no longer needs, and Svelte's completion callback parameter is typed.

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

## 0.12.0

### Minor Changes

- **`completionBehaviour` on `PathDefinition`** — controls what the engine does after a path completes. `"stayOnFinal"` (default) keeps the completed snapshot in place; `"dismiss"` sets snapshot to `null`; `"reset"` calls `restart()` automatically.

- **Per-step `hasAttemptedNext` persistence** — `snapshot.hasAttemptedNext` is now tracked per step (keyed by step ID) and persists when the user navigates away and back. No longer resets on `previous()` or `goToStep()`. Cleared only on `start()` / `restart()`.

- **`validateOnLeave` option on `goToStep` / `goToStepChecked`** — `goToStep(stepId, { validateOnLeave: true })` marks the departing step as attempted before navigating, so inline field errors appear if the user returns to that tab. Designed for tab bar click handlers.

## 0.11.0

## 0.10.1

### Patch Changes

- Merge defineServices and ServiceUnavailableError into core. Fix camelCase fallback for hyphenated step IDs in Svelte PathShell. Update all package READMEs and documentation.

## 0.9.0

### Minor Changes

- New `@daltonr/pathwrite-store` package replaces `@daltonr/pathwrite-store-http`.

  - Adds `AsyncStorageStore` for React Native local persistence — pass any async key-value adapter (`@react-native-async-storage/async-storage` works directly)
  - Renames `httpPersistence` → `persistence` (works with any `PathStore`, not just HTTP)
  - Angular `PathShellComponent`: adds `[engine]` input for externally managed engines; renames outputs `complete`, `cancel`, `event` (breaking)
  - React Native `PathShell`: numbered step dots with titles in progress header; adds `disableBodyScroll` prop
  - React adapter: adds `useField` binding helper
  - Svelte adapter: fixes `PathShell` step rendering and import path

## 0.8.0 - 2026-03-26

### Breaking Changes

- **Renamed `fieldMessages` to `fieldErrors`** — Now that `fieldWarnings` exists, `fieldMessages` was ambiguous. Rename your step definitions and snapshot references accordingly.

### Minor Changes

- **Added `onComplete` and `onCancel` callbacks to `PathDefinition`** — Define completion and cancellation handlers directly on the path definition instead of subscribing to events. Callbacks are only invoked for top-level paths (sub-path completion/cancellation continues to use parent step hooks).
- **Added `resetStep()` method** — Resets the current step's data to what it was when the step was entered. Useful for "Clear" or "Reset" buttons. Emits a `stateChanged` event with cause `"resetStep"`.
- **Added `isDirty` to `PathSnapshot`** — Automatically tracks whether any data has changed since entering the current step. Resets on navigation or `resetStep()`. Zero configuration required.
- **Added `stepEnteredAt` to `PathSnapshot`** — Captures `Date.now()` when each step is entered. Useful for analytics, timeout warnings, and logging. Persisted and restored with state. Zero configuration required.
- **Added `fieldWarnings` to `PathStep` and `PathSnapshot`** — Same shape as `fieldErrors` but purely informational; warnings never block navigation. Perfect for "Did you mean gmail.com?" hints or soft advisories.

## 0.7.0 - 2026-03-24

### Minor Changes

- **No core changes** — This is a coordinated release with `@daltonr/pathwrite-store-http@0.7.0` which adds `LocalStorageStore` for browser-local persistence. The core engine is unchanged; all adapters remain compatible.

## 0.6.3

### Patch Changes

- 24d12ea: Change default `validationDisplay` from `"summary"` to `"inline"` across all shell components. Documentation updates including full Svelte adapter coverage in the Developer Guide.

## 0.6.2

## 0.6.1

## 0.5.0

## 0.4.0 - 2026-03-21

### Documentation

- **Comprehensive documentation overhaul** — All features that existed but were undocumented are now properly explained:
  - `isFirstEntry` flag usage in lifecycle hooks
  - `onSubPathCancel` hook for tracking abandoned sub-paths
  - Guard safety: warnings about guards running before `onEnter` on first entry
  - Defensive coding patterns for guards (nullish coalescing)
  - `restart()` method for "start over" flows

### Notes

No code changes in this release. All features listed were already implemented in v0.3.0-0.3.1 but lacked comprehensive documentation. This release focuses on making the API discoverable and easier to use correctly.

## 0.3.1

### Patch Changes

- **Guard and `validationMessages` error resilience** — `evaluateGuardSync` and
  `evaluateValidationMessagesSync` now wrap execution in `try/catch`. If a guard or
  validation hook throws, Pathwrite logs a descriptive `console.warn` (step ID +
  thrown value + note about before-`onEnter` timing) and returns the safe default
  (`true` / `[]`) so the UI stays operable. Write guards defensively:
  `(data.name ?? "").trim().length > 0` rather than `data.name.trim().length > 0`.

- **`restart(path, initialData?)`** — new `PathEngine` method that tears down any
  active path and sub-path stack without firing lifecycle hooks or emitting
  `cancelled`, then immediately starts the given path fresh. Safe to call at any
  time. Use for "Start over" / retry flows without remounting the host component.

- **`.pw-shell__btn--back` CSS rule** — `shell.css` now defines an explicit modifier
  for the Back button (transparent background, primary-coloured border and text,
  `primary-light` hover). Previously the Back button fell back to the neutral base
  `.pw-shell__btn` style and was visually indistinguishable from a generic button.
  All three adapters copy `shell.css` at build time so no adapter source changes are
  required for this fix.

### Minor Changes

- New core features and adapter parity improvements.

  **`isFirstEntry` on `PathStepContext`** — `ctx.isFirstEntry` is `true` the first time a step is entered within the current path instance, and `false` on all subsequent re-entries (e.g. after navigating Back). Available in all hooks (`onEnter`, `onLeave`, `canMoveNext`, `canMovePrevious`, `validationMessages`, `onSubPathComplete`, `onSubPathCancel`). Fixes the silent footgun where `onEnter` would reset data on re-entry.

  **`startSubPath` meta parameter** — `startSubPath(path, data?, meta?)` accepts an optional `meta: Record<string, unknown>` object that is stored on the sub-path and returned unchanged as the 4th argument of `onSubPathComplete` and `onSubPathCancel`. Eliminates the workaround of embedding correlation keys inside the sub-path's data when iterating over a collection.

  **`onSubPathCancel` hook on `PathStep`** — fires when a sub-path is cancelled (either via `cancel()` or by pressing Back on the sub-path's first step). Receives `(subPathId, subPathData, ctx, meta?)` — the same signature as `onSubPathComplete`. Return a patch to record a skipped or declined outcome in the parent path's data.

  **Angular shell header/footer overrides** — `PathShellHeaderDirective` (`pwShellHeader`) and `PathShellFooterDirective` (`pwShellFooter`) allow replacing the default progress bar and navigation buttons with custom templates. Matches the `renderHeader`/`renderFooter` render props in the React adapter and the `#header`/`#footer` named slots in the Vue adapter. Exported `PathShellActions` interface for typed access to navigation callbacks.

  **Adapter parity fixes** — `goToStepChecked` added to `PathShellActions` in React and Vue; stale `previous()` JSDoc corrected in React and Vue source; `PathShell` component fully documented in React and Vue READMEs.

## 0.2.1

### Patch Changes

- Fix TypeScript contravariance: `start()` and `startSubPath()` now accept `PathDefinition<any>` at their public boundaries, so a typed `PathDefinition<MyData>` can be passed directly without casting. The Angular shell `[path]` input, React `PathShellProps.path`, and Vue `PathShell` path prop are updated consistently.

## 0.2.0

### Minor Changes

- **New: `validationMessages` hook on `PathStep`**

  Add `validationMessages?: (ctx) => string[]` to `PathStep`. The engine evaluates it synchronously on every snapshot and exposes the result as `validationMessages: string[]` on `PathSnapshot`. The default shell in all three adapters (Angular `<pw-shell>`, React `<PathShell>`, Vue `<PathShell>`) renders the list below the step body automatically — hidden when empty. Async functions default to `[]`; keep the hook synchronous.

  **New: `goToStepChecked(stepId)` on `PathEngine` and all adapters**

  Jumps directly to a step by ID while respecting the current step's navigation guard: `canMoveNext` when going forward, `canMovePrevious` when going backward. Navigation is blocked (and `stateChanged` still emitted) if the guard returns false. `onLeave` / `onEnter` only fire when the guard permits. The original `goToStep` (which bypasses guards) is still available for administrative use cases.

  **Breaking change: `previous()` from the first step of a top-level path is now a no-op**

  Previously, calling `previous()` when already on step 1 silently triggered a full `cancelled` event and destroyed all path state. This was surprising and inconsistent with every other blocked-navigation case. It now returns immediately without emitting any event. To cancel from step 1, call `cancel()` explicitly. Sub-path behaviour is unchanged: `previous()` on a sub-path's first step still pops back to the parent path.

  **Angular: `PathFacade<TData>` generic**

  `PathFacade` is now generic. `state$`, `stateSignal`, `snapshot()`, and `setData()` are all typed against `TData`. Inject untyped and cast: `inject(PathFacade) as PathFacade<MyData>`.

  **Angular: `stateSignal` on `PathFacade`**

  `PathFacade` now ships a pre-wired `stateSignal: Signal<PathSnapshot | null>` field updated synchronously alongside `state$`. No `toSignal()` call or injection context required.

  **Angular: `syncFormGroup` utility**

  `syncFormGroup(facade, formGroup, destroyRef?)` syncs an Angular `FormGroup` to the engine via `setData` on every value change, keeping `canMoveNext` guards reactive without manual event binding. Uses `getRawValue()` so disabled controls are always included. `@angular/forms` is an optional peer dependency.

## 0.1.4

### Patch Changes

- 9883477: **Typed `setData` in React and Vue adapters**

  `setData` now accepts a generic key/value constraint when `usePath<TData>()` is called with a typed data interface. Passing a wrong key or a value that doesn't match the declared type is a compile-time TypeScript error. Non-generic users (`usePath()` with no type argument) are completely unaffected — the signature collapses to `(key: string, value: unknown)` as before.

  **Fix: CSS stylesheet import path in shell.css**

  The usage comment at the top of the shared `shell.css` file referenced the non-existent `@daltonr/pathwrite-shell.css` package. It now shows the correct per-adapter import paths.

## 0.1.2

### Patch Changes

- 06f6864: Add optional generic on usePath/usePathContext to type snapshot.data; update PathShell APIs (React uses steps map, Vue uses named slots); sync DEVELOPER_GUIDE with current codebase

## 0.1.1

### Patch Changes

- Initial Release of Pathwrite
