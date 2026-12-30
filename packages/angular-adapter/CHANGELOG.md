# @daltonr/pathwrite-angular

## 0.22.0

### Minor Changes

- dc56992: **A shell's `labels` can follow the open path.** Pass a function of the snapshot to use other texts in a sub-path or on one step, such as "Save" on a sub-path's last button:

  ```tsx
  labels={(snapshot) => (snapshot && snapshot.nestingLevel > 0 ? { next: "Save", cancel: "Close" } : {})}
  ```

  The adapters also export the types `StepChoice`, `StepSummary` and the new `ShellLabelsProp`.

### Patch Changes

- a4e1c05: **A custom header replaces the whole progress area, as documented.** The shell still added its own root progress bar while a sub-path was open, and React, Vue, Svelte and React Native showed the default header above the completion panel.

  **Behaviour change:** with a custom header, `progressLayout` no longer adds a root bar; use `snapshot.rootProgress` to draw one. In those four, the custom header is now also called with the finished snapshot. Return nothing when `snapshot.status` is `"completed"` to leave it out.

- a1b2dbf: **Jest can find the packages.** An app that tests with Jest got "Cannot find module '@daltonr/pathwrite-core'", because the packages named an entry point only for `import`. They now have a default one too. The packages are ES modules, so Jest also has to compile them: add `@daltonr` to the exceptions in `transformIgnorePatterns`.
- Updated dependencies [a1b2dbf]
- Updated dependencies [dc56992]
- Updated dependencies [dc56992]
  - @daltonr/pathwrite-core@0.22.0

## 0.21.0

### Patch Changes

- Updated dependencies [ffa3b37]
- Updated dependencies [fbe1f9c]
  - @daltonr/pathwrite-core@0.21.0

## 0.20.0

### Minor Changes

- 4c2993a: `PathShell`'s template now uses Angular's built-in control flow (`@if`, `@for`) in place of `*ngIf` and `*ngFor`, which Angular has deprecated and plans to remove. What it renders is the same, and there is nothing to change in your app. Angular 17 to 22 are supported, as before; both ends of that range are now tested in CI.
- bcb82c3: **Angular now checks what you use in a custom header, footer or completion template.** The snapshot and `actions` had no types there, so a misspelling such as `actions.back()` compiled and failed when the button was pressed. With `strictTemplates` it is now a compile error, and editors can suggest the names.

  `s.data` can still be used freely, because a template cannot be told your data type. For typed data, render a component that calls `usePathContext<TData>()`.

  A template that compiled with a mistake in it stops compiling. Nothing changes when the app runs.

### Patch Changes

- Updated dependencies [536df9b]
  - @daltonr/pathwrite-core@0.20.0

## 0.19.0

### Minor Changes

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

- b453c4d: **The web shells' step indicator fits its card, however many steps there are.** Labels never wrapped, so a path of eight or more steps, or of about four on a phone, ran out of the shell and off the screen. Labels now wrap, and steps that do not fit start another row. With eight steps or more, or four or more on a screen up to 480px wide, the indicator is one row of dots with the name of the current step under it. The other names are still read by screen readers.

  The change is in the stylesheet only (`dist/index.css`). `.pw-shell__steps` is now a grid rather than a flex row, so check any CSS of your own that relied on that.

- 94cdb53: **The web shells tell screen readers about errors, warnings and progress.** Before, a message that appeared after pressing Next was only visible.

  - The validation summary, the blocking error and the error panel are announced as they appear (`role="alert"`).
  - Warnings are announced politely, in a `role="status"` region.
  - The progress steps are a list, and the current one has `aria-current="step"`.

  A custom header, footer or step is unchanged, and an error message you render yourself is still yours to announce, for example with `role="alert"`.

  **Markup change:** `.pw-shell__validation` and `.pw-shell__warnings` now each sit inside a `<div>`. Nothing looks different with the supplied stylesheet, but a selector such as `.pw-shell > .pw-shell__validation` no longer matches.

### Patch Changes

- 8892af9: **`isLastStep` is about the active path, like `isFirstStep`, `stepIndex` and `stepCount`.** It was always `false` in a sub-path. **Behaviour change:** a footer of your own that says "Submit" on the last step should now check `nestingLevel === 0` too. The shells do.

  - `startSubPath()` after a failed navigation clears the error and goes ahead, as every other navigation does. It did nothing.
  - `suspend()` does nothing when there is no path. It emitted `suspended` with an empty `pathId`.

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

### Minor Changes

- 51e1b3a: **A path can ask before it is cancelled.** Give its definition a `confirmCancel` question, such as `"Discard this application?"`, and the `PathShell` Cancel button asks it in place of the footer, with Keep and Discard buttons. A path without one is cancelled at once, as before. Sub-paths have their own question. See [Confirming a cancel](https://github.com/richardadalton/pathwrite/blob/main/docs/developer-guide/02-adapters.md#confirming-a-cancel).

  - New `PathShell` props: `confirm` asks through your own dialog instead of the panel; `keepLabel` and `discardLabel` name the panel's buttons.
  - A `cancel()` you call yourself, from a step, a custom footer or `usePath()`, still never asks. `confirmThenCancel(engine, confirm)`, exported from core and every adapter, cancels after asking the path's question.
  - `snapshot.runId` identifies one run of a path, and a "yes" applies only to the run it was asked about. `snapshot.confirmCancel` is the active path's question.
  - React Native: the shell now asks iOS to announce the question, and the error panel, which was silent on iOS before.

  **TypeScript:** `runId` is a required field of `PathSnapshot`. Code that builds a snapshot by hand, such as a test, must add one (`runId: 1` will do). Nothing changes at runtime.

### Patch Changes

- Updated dependencies [51e1b3a]
  - @daltonr/pathwrite-core@0.18.0

## 0.17.1

### Patch Changes

- Updated dependencies [18e8f04]
  - @daltonr/pathwrite-core@0.17.1

## 0.17.0

### Minor Changes

- 86864cf: **Breaking: a nested shell with `restoreKey` stores only `{ data, serializedState }`.** The value under `data[restoreKey]` used to be the whole inner snapshot plus `serializedState`, which stored the inner data twice along with every derived field. It is now the inner path's data and the inner engine's `exportState()`, typed `RestoreKeyValue<TData>` (exported from core and every adapter). Read inner values from `data[restoreKey].data`, as before; anything that read another snapshot field there (`stepId`, `fieldErrors`, ...) no longer finds it.

  The shells no longer restore a value written by 0.12, which held no `serializedState`: that restore started the inner path and jumped to the stored step, replaying its hooks and losing its attempted and visited state. Such a value, like one whose state no longer fits the path definition, now starts the inner path afresh from `initialData`.

  The nested demos' completion screens read the stored value as if it were the inner data, so the laptop and permissions they showed were always empty; they now read `details.data`.

- 2b40b44: **Breaking: `validateWhen` no longer calls `validate()` on the engine.** It is now a render input: while it is true, the shell's summary and its steps show errors, and the context carries a new `showErrors` value (React and React Native `usePathContext().showErrors`, Vue `.showErrors.value`, Solid `.showErrors()`, Svelte `ctx.showErrors`, Angular `usePathContext().showErrors()` / `PathFacade.showErrors`). It is true once the user has attempted Next, after `validate()`, or while `validateWhen` is true. React's `useField` and `FieldError` read it.

  Because nothing has to reach the engine at the right moment, `validateWhen` now works with an `engine` prop started after the shell mounts, which it silently did not before, and the re-apply after `start()` that each shell needed is gone. It also follows the prop: errors hide again when it goes false, where `validate()` was sticky.

  To migrate: a step component that gated errors on `snapshot.hasAttemptedNext || snapshot.hasValidated` to honour `validateWhen` should read `showErrors` from the context instead. `validate()` and `snapshot.hasValidated` are unchanged for apps that call `validate()` themselves. A custom Svelte shell that calls `setPathContext()` must now provide `showErrors`.

### Patch Changes

- ec0b6ea: The documentation no longer teaches disabling Next until a step is valid, which hides why the user cannot move on: field errors appear once Next is attempted, and a guard's reason reaches `blockingError` only when `next()` runs. Every example now disables Next only while a navigation is pending, the way the shells do; the navigation guide's "Keep Next pressable" section explains why, and how to build "disabled until valid" on `fieldErrors` instead. The Angular and Svelte JSDoc examples are corrected the same way.
- Updated dependencies [30f43f8]
- Updated dependencies [ec0b6ea]
- Updated dependencies [86864cf]
  - @daltonr/pathwrite-core@0.17.0

## 0.16.3

### Patch Changes

- @daltonr/pathwrite-core@0.16.3

## 0.16.2

### Patch Changes

- @daltonr/pathwrite-core@0.16.2

## 0.16.1

### Patch Changes

- c7bc532: Every adapter now updates its snapshot on every engine event, not only on `stateChanged`, `resumed`, `completed` and `cancelled`. An event that carries a snapshot is used as is; for any other event (today, `suspended`) the adapter re-reads `engine.snapshot()`. An adapter can no longer stay stale because the engine changed state on an event it didn't listen for, which is how the error panel stayed up after `suspend()` before the core fix in this release. One visible effect: Angular's `state$` (and each adapter's snapshot) now also updates after a `suspended` event.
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

- adc6465: **Breaking: step templates are keyed `pathId:stepId`** in every `PathShell`. Fixes [#1](https://github.com/richardadalton/pathwrite/issues/1): a parent path and a sub-path that shared a step id rendered the same template, silently.

  Every adapter now looks up the active step's template with exactly one key, `` `${pathId}:${formId ?? stepId}` ``. There are no fallbacks.

  ```tsx
  // path.id === "claim", subPath.id === "add-receipt"
  steps={{
    "claim:details":       <ClaimantForm />,
    "claim:receipts":      <ReceiptsList />,
    "add-receipt:details": <ReceiptDetails />,
  }}
  ```

  Vue slots are named the same way (`<template #claim:details>`), as are Angular templates (`<ng-template pwStep="claim:details">`).

  To migrate:

  - **Prefix every key with its path's id.** This includes the keys for sub-path steps, which go in the same map as the parent's.
  - **For a `StepChoice`, use the selected inner step's id.** A template registered under the choice's own id is no longer used. To share one template between the inner steps, branch on `snapshot.formId` inside it.
  - **Svelte:** the camelCase fallback for hyphenated ids is gone, and so is the exported `stepIdToCamelCase`. Quote the key instead: `"signup:cover-letter"`.
  - **Angular:** `PathStepDirective`'s input property is now `key` rather than `stepId`. Templates still set it with `pwStep="…"`.

### Patch Changes

- aa9425b: Cap the Angular peer ranges (`@angular/core`, `@angular/common`, `@angular/forms`) at `<23`. The adapter has been checked on Angular 22.3: a production build with `strictTemplates`, and a run through a sub-path with Angular's default zoneless change detection. Angular 22 marks `*ngIf` and `*ngFor`, which the shell still uses, for removal in a future major, so the open `>=17.0.0` range would have let a consumer install a release the adapter cannot run on.
- Updated dependencies [71d2265]
- Updated dependencies [d102ca0]
  - @daltonr/pathwrite-core@0.16.0

## 0.15.0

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

- dad0380: Every adapter re-exports the `StepStatus` type (`"completed" | "current" | "upcoming"`, the `status` of each entry in `snapshot.steps`) alongside the other core types, so custom headers need not import it from core directly.
- Updated dependencies [41055d4]
  - @daltonr/pathwrite-core@0.14.0

## 0.13.1

### Patch Changes

- Documentation only — no code changes. The README quick starts now compile as written: core's data type extends `PathData` (the example failed to type-check before), Solid's and Vue's step components import the shared data type instead of referring to one declared in another file, React Native imports only what it uses, the React / React Native examples drop null guards the non-null context snapshot no longer needs, and Svelte's completion callback parameter is typed.
- Updated dependencies
  - @daltonr/pathwrite-core@0.13.1

## 0.13.0

### Patch Changes

- 3afacac: `<pw-shell>` shows "No active path." after the path is cancelled (or dismissed on completion) instead of an empty `.pw-shell`, like the other shells, and wraps the completion panel in `.pw-shell__body` so the shared stylesheet applies to it.
- b46447a: `usePathContext()` now exposes the full action surface in every adapter. Svelte's `PathContext` lacked `start`, `startSubPath` and `validate`, so a step component could not launch a sub-path through the context; it now extends `UsePathReturn`, and `<PathShell>` provides all three. Angular's `UsePathContextReturn` lacked `validate()`; it is now derived from `PathFacade` (`Pick<PathFacade, FacadeContextMethod>`) and forwards `validate()`. Both were hand-written copies of the hook / facade surface that fell behind when `validate()` was added; each adapter now has a type-level test asserting the context matches its hook or facade, so this cannot recur silently.
- 0b3c860: Custom shell headers follow one rule in every shell: shown whenever progress is not hidden (`hideProgress`, `layout="tabs"`), including for a single-step path; only the default progress header additionally hides for one step. Angular's `pwShellHeader` ignored `hideProgress` and `layout="tabs"`; Solid's `renderHeader` and React Native's `renderHeader` were hidden for single-step paths.
- 42cbd0a: `restoreKey` restores a remounted inner shell in place. The value stored under `data[restoreKey]` is still the inner `PathSnapshot` (so outer steps keep reading `data.<key>.data.<field>`), but it now also carries a `serializedState` field — the inner engine's `exportState()`. On remount the inner engine is rebuilt from it with `PathEngine.fromState()` instead of starting the path and jumping to the step, which re-ran `onEnter` on the first step and `onLeave` / `onEnter` on the way to the target on every remount and lost attempted / visited state (a blocked attempt's errors vanished when the user came back). A stored value without `serializedState`, written by an older version, still restores the old way. Every shell has a remount test for this. Angular's `PathFacade` gains an `engine` getter.
- f64b309: `PathShell` now falls back from a `StepChoice`'s inner step id (`formId`) to the slot's own `stepId` when looking up step content, as the React, Vue and Svelte shells already did. A choice registered under its own id (`steps={{ type: ... }}` / `<ng-template pwStep="type">`) rendered blank in Angular and Solid; content registered under the inner id still takes precedence.
- 449dae5: `PathShell` now honours `validateWhen` when it is already `true` at mount. The shells applied it before the mount-time `start()`, which resets the engine's validated flag, so a nested shell that remounted with `validateWhen` bound to the outer step's `hasAttemptedNext` (the tabbed layout) never showed its inner errors. Vue's watcher also was not immediate, so a true initial value was never applied at all. All four shells now re-apply `validateWhen` once the path (and any `restoreKey` jump) has settled. Solid and Svelte already ran the effect after `start()` and are unchanged; every shell now has a regression test for the case.
- Updated dependencies [ca1eba7]
  - @daltonr/pathwrite-core@0.13.0

## 0.12.0

### Minor Changes

- **`completionBehaviour`** — `"stayOnFinal"` (default), `"dismiss"`, or `"reset"`. Use the `[pwShellCompletion]` directive to render a custom done screen when `stayOnFinal` is active.

- **`restoreKey` input on `<pw-shell>`** — pass a string key and the inner shell automatically saves its full state (data + active step) into the outer path's data on every change, restoring on remount. Eliminates state loss when navigating away from a wizard step that hosts a nested shell.

- **`layout` input on `<pw-shell>`** _(replaces `footerLayout`)_ — accepted values: `"auto"` (default), `"wizard"`, `"form"`, `"tabs"`. The new `"tabs"` value hides both the progress header and footer in a single prop.

- **`validateWhen` input on `<pw-shell>`** — when it becomes `true`, calls `validate()` on the engine. Bind to the outer snapshot's `hasAttemptedNext` when nesting a shell inside a wizard step.

- **`services` input on `<pw-shell>` + `usePathContext<TData, TServices>()`** — pass an arbitrary services object to all step components without prop-drilling. Stored on the scoped `PathFacade` instance; access it as `usePathContext<TData, TServices>().services`.

- **`goToStep(stepId, options?)` / `goToStepChecked(stepId, options?)`** on both `PathFacade` and `usePathContext()` — both now accept `{ validateOnLeave: true }` to mark the departing step as attempted before navigating.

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

## 0.8.0 - 2026-03-26

### Breaking Changes

- **Renamed `fieldMessages` to `fieldErrors`** — Update snapshot references and step definitions.

### Minor Changes

- **`fieldWarnings` rendering in shell** — Warnings rendered in amber; never block navigation.
- **`onComplete` / `onCancel` props on `PathShell`** — Pass handlers directly on the shell component.
- **`resetStep()` exposed** — Call to revert current step data to its entry state.
- **New snapshot fields** — `isDirty`, `stepEnteredAt`, and `fieldWarnings` all passed through.

## 0.7.0 - 2026-03-24

### Patch Changes

- Coordinated release with `@daltonr/pathwrite-store-http@0.7.0` which adds `LocalStorageStore` for browser-local persistence. No adapter changes.
- Updated dependencies
  - @daltonr/pathwrite-core@0.7.0

## 0.6.3

### Patch Changes

- 24d12ea: Change default `validationDisplay` from `"summary"` to `"inline"` across all shell components. Documentation updates including full Svelte adapter coverage in the Developer Guide.
- Updated dependencies [24d12ea]
  - @daltonr/pathwrite-core@0.6.3

## 0.6.2

### Patch Changes

- @daltonr/pathwrite-core@0.6.2

## 0.6.1

### Patch Changes

- @daltonr/pathwrite-core@0.6.1

## 0.5.0

### Patch Changes

- @daltonr/pathwrite-core@0.5.0

## 0.4.0 - 2026-03-21

### Documentation

- **Complete sub-path workflow examples** — Added comprehensive approver collection example showing:
  - Collection iteration with sub-paths
  - `meta` correlation field for tracking items
  - `onSubPathComplete` and `onSubPathCancel` usage
  - Template co-location with `pwStep` directives
- **Guards and lifecycle hooks guide** — New section covering:
  - Warning: guards run before `onEnter` on first entry
  - Defensive coding patterns (nullish coalescing)
  - `isFirstEntry` flag usage examples
  - `onEnter` vs `initialData` guidance
- **CSS custom properties reference** — Complete list of all `--pw-*` theming variables with defaults

### Updated dependencies

- @daltonr/pathwrite-core@0.4.0

## 0.3.1

### Patch Changes

- **`restart(path, initialData?)`** — new `PathFacade` method. Tears down any
  active path (without firing hooks) and immediately starts the given path fresh.
  Safe to call at any time. Use for "Start over" / retry flows without destroying
  and re-creating the component that provides the facade.

- **`PathShellActions.restart()`** — the `actions` object passed to custom
  `pwShellFooter` templates now includes `restart()`, which restarts the shell's
  own `[path]` input with its own `[initialData]` input. Matches the `restart()`
  action already present in Vue's `#footer` slot and React's `renderFooter` prop.

- Updated dependencies
  - @daltonr/pathwrite-core@0.3.1

### Minor Changes

- New core features and adapter parity improvements.

  **`isFirstEntry` on `PathStepContext`** — `ctx.isFirstEntry` is `true` the first time a step is entered within the current path instance, and `false` on all subsequent re-entries (e.g. after navigating Back). Available in all hooks (`onEnter`, `onLeave`, `canMoveNext`, `canMovePrevious`, `validationMessages`, `onSubPathComplete`, `onSubPathCancel`). Fixes the silent footgun where `onEnter` would reset data on re-entry.

  **`startSubPath` meta parameter** — `startSubPath(path, data?, meta?)` accepts an optional `meta: Record<string, unknown>` object that is stored on the sub-path and returned unchanged as the 4th argument of `onSubPathComplete` and `onSubPathCancel`. Eliminates the workaround of embedding correlation keys inside the sub-path's data when iterating over a collection.

  **`onSubPathCancel` hook on `PathStep`** — fires when a sub-path is cancelled (either via `cancel()` or by pressing Back on the sub-path's first step). Receives `(subPathId, subPathData, ctx, meta?)` — the same signature as `onSubPathComplete`. Return a patch to record a skipped or declined outcome in the parent path's data.

  **Angular shell header/footer overrides** — `PathShellHeaderDirective` (`pwShellHeader`) and `PathShellFooterDirective` (`pwShellFooter`) allow replacing the default progress bar and navigation buttons with custom templates. Matches the `renderHeader`/`renderFooter` render props in the React adapter and the `#header`/`#footer` named slots in the Vue adapter. Exported `PathShellActions` interface for typed access to navigation callbacks.

  **Adapter parity fixes** — `goToStepChecked` added to `PathShellActions` in React and Vue; stale `previous()` JSDoc corrected in React and Vue source; `PathShell` component fully documented in React and Vue READMEs.

### Patch Changes

- Updated dependencies
  - @daltonr/pathwrite-core@0.3.0

## 0.2.1

### Patch Changes

- Fix TypeScript contravariance: `start()` and `startSubPath()` now accept `PathDefinition<any>` at their public boundaries, so a typed `PathDefinition<MyData>` can be passed directly without casting. The Angular shell `[path]` input, React `PathShellProps.path`, and Vue `PathShell` path prop are updated consistently.
- Updated dependencies
  - @daltonr/pathwrite-core@0.2.1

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

### Patch Changes

- Updated dependencies
  - @daltonr/pathwrite-core@0.2.0

## 0.1.4

### Patch Changes

- 9883477: **Typed `setData` in React and Vue adapters**

  `setData` now accepts a generic key/value constraint when `usePath<TData>()` is called with a typed data interface. Passing a wrong key or a value that doesn't match the declared type is a compile-time TypeScript error. Non-generic users (`usePath()` with no type argument) are completely unaffected — the signature collapses to `(key: string, value: unknown)` as before.

  **Fix: CSS stylesheet import path in shell.css**

  The usage comment at the top of the shared `shell.css` file referenced the non-existent `@daltonr/pathwrite-shell.css` package. It now shows the correct per-adapter import paths.

- Updated dependencies [9883477]
  - @daltonr/pathwrite-core@0.1.4

## 0.1.2

### Patch Changes

- 06f6864: Add optional generic on usePath/usePathContext to type snapshot.data; update PathShell APIs (React uses steps map, Vue uses named slots); sync DEVELOPER_GUIDE with current codebase
- Updated dependencies [06f6864]
  - @daltonr/pathwrite-core@0.1.2

## 0.1.1

### Patch Changes

- Initial Release of Pathwrite
- Updated dependencies
  - @daltonr/pathwrite-core@0.1.1
