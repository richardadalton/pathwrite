# @daltonr/pathwrite-solid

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

### Minor Changes

- 1c22d7c: **The framework versions each package accepts now match the ones it is known to work on.** They had no upper limit, so npm would have installed Pathwrite beside a major version that did not exist yet, and some lower limits were wrong.

  | Package      | Before            | Now                                 |
  | ------------ | ----------------- | ----------------------------------- |
  | React        | 18 and later      | 18 and 19                           |
  | React Native | 0.72 and later    | 0.76 and later, with React 18 or 19 |
  | Vue          | 3.3 and later     | 3.3 and later 3.x                   |
  | Svelte       | 5.0 and later     | 5.26 and later 5.x                  |
  | Solid        | 1.8 and later 1.x | 1.9.8 and later 1.x                 |

  The Solid package never worked on versions before 1.9.8: it calls a function that they do not have.

### Patch Changes

- Updated dependencies [ffa3b37]
- Updated dependencies [fbe1f9c]
  - @daltonr/pathwrite-core@0.21.0

## 0.20.0

### Minor Changes

- a7f8db2: **Breaking (Solid): a step's render function no longer receives the snapshot.** Read it in the step with `usePathContext()`, as in every other adapter. A step that changes data needed that already, and it types `data` for you.

  ```tsx
  // Before
  steps={{ "signup:details": (snap) => <DetailsStep snapshot={snap} /> }}
  const data = () => props.snapshot.data as SignupData;

  // After
  steps={{ "signup:details": () => <DetailsStep /> }}
  const { snapshot } = usePathContext<SignupData>();
  const data = () => snapshot().data;
  ```

  `renderHeader`, `renderFooter` and `completionContent` still receive it.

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

- 0d7b9bf: **Steps see a changed `services` prop.** `PathShell` read the prop once, so `usePathContext().services` kept the first value for as long as the shell was mounted. It now follows the prop. Read it as `path.services` where you use it: destructuring it takes the value it has at that moment.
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

- 5d37951: Cap the `solid-js` peer range at `<2`. Solid 2.0 became npm's `latest` on 6 December 2026. It no longer exports `solid-js/web` and removes APIs the adapter uses, such as `onMount` and `on`. With the open `>=1.8.0` range, a fresh install pulled in Solid 2, and the adapter threw on import. Solid 2 support will come in a later release.
- Updated dependencies [71d2265]
- Updated dependencies [d102ca0]
  - @daltonr/pathwrite-core@0.16.0

## 0.15.0

### Patch Changes

- Updated dependencies [0a0ada2]
  - @daltonr/pathwrite-core@0.15.0

## 0.14.1

### Patch Changes

- **`@daltonr/pathwrite-solid` can now be imported.** Every published version from 0.6.0 to 0.14.0 shipped a `dist` built by `tsc`, which cannot compile Solid: `solid-js/jsx-runtime` is types only, and Solid's JSX has to be transformed by `babel-preset-solid` into fine-grained DOM operations. The emitted bundle imported `jsx`, `jsxs` and `Fragment` from a module that exports none of them, so `import "@daltonr/pathwrite-solid"` threw for every consumer. The repository never caught it because the eight Solid demos aliased the package to its source.

  The runtime build now goes through `vite-plugin-solid` and `tsc` emits declarations only. Two builds are published, because a Solid component compiled for the DOM calls client-only APIs at module scope and throws under a server runtime: `dist/index.js` (`generate: "dom"`) and `dist/server.js` (`generate: "ssr"`), both hydratable so they can be used as a pair.

  **New `solid` export condition.** The package now exposes its source at the `solid` condition, which `vite-plugin-solid` puts first in its resolve conditions. A consumer running their own Solid toolchain compiles `src/index.tsx` for their own target, so dom versus ssr generation and hydration match their application exactly, and the output tree-shakes against their build. Consumers without a Solid compiler in the pipeline fall back to the `node`, `browser` and `import` conditions.

  The eight Solid demos no longer alias the adapter to its source. They resolve it through the published export map, the same way a consumer's project does.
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

- fe25e97: An `engine` that arrives after mount is adopted. `PathShell`'s `engine` prop (and `usePath({ engine })`) used to be read once at mount; an engine passed later — the common case when `restoreOrStart()` resolves asynchronously — was silently ignored while the shell kept driving its own path. The hook now tracks the engine in each framework's idiom (React / React Native: re-read on every render; Vue: a plain engine, ref or getter, watched; Solid: a plain engine or accessor, tracked; Svelte: a getter over the reactive prop) and, when it changes, re-subscribes and re-seeds its snapshot from the new engine. Angular already adopted a late `[engine]` via `ngOnChanges`; that is now pinned by a test. Set `autoStart` to `false` when the engine is expected later and the shell should not start its own path meanwhile.
- 0b3c860: Custom shell headers follow one rule in every shell: shown whenever progress is not hidden (`hideProgress`, `layout="tabs"`), including for a single-step path; only the default progress header additionally hides for one step. Angular's `pwShellHeader` ignored `hideProgress` and `layout="tabs"`; Solid's `renderHeader` and React Native's `renderHeader` were hidden for single-step paths.
- 42cbd0a: `restoreKey` restores a remounted inner shell in place. The value stored under `data[restoreKey]` is still the inner `PathSnapshot` (so outer steps keep reading `data.<key>.data.<field>`), but it now also carries a `serializedState` field — the inner engine's `exportState()`. On remount the inner engine is rebuilt from it with `PathEngine.fromState()` instead of starting the path and jumping to the step, which re-ran `onEnter` on the first step and `onLeave` / `onEnter` on the way to the target on every remount and lost attempted / visited state (a blocked attempt's errors vanished when the user came back). A stored value without `serializedState`, written by an older version, still restores the old way. Every shell has a remount test for this. Angular's `PathFacade` gains an `engine` getter.
- f64b309: `PathShell` now falls back from a `StepChoice`'s inner step id (`formId`) to the slot's own `stepId` when looking up step content, as the React, Vue and Svelte shells already did. A choice registered under its own id (`steps={{ type: ... }}` / `<ng-template pwStep="type">`) rendered blank in Angular and Solid; content registered under the inner id still takes precedence.
- 2b27f9e: `PathShell` no longer tears down and re-creates the current step component on every engine event. The step render function used to be called inside a tracked render position that read the `{ equals: false }` snapshot signal, so each `setData` (every keystroke) destroyed the step and rebuilt it — the `<input>` lost its DOM node, focus and local state. The rendered step is now keyed on its identity (path, nesting level, step / form id), created once when the step becomes current and kept until the path moves on. The `snapshot` argument passed to the render function is live: its properties read the current snapshot reactively, so `(snap) => <Step snapshot={snap} />` with `createMemo(() => props.snapshot.data)` inside keeps working. `usePathContext().snapshot()` is unchanged.
- Updated dependencies [ca1eba7]
  - @daltonr/pathwrite-core@0.13.0

## 0.12.0

### Minor Changes

- **`completionBehaviour`** — `"stayOnFinal"` (default), `"dismiss"`, or `"reset"`. Use the `completionContent` prop to render a custom done screen when `stayOnFinal` is active.

- **`restoreKey` prop on `PathShell`** — pass a string key and the inner shell automatically saves its full state (data + active step) into the outer path's data on every change, restoring on remount. Eliminates state loss when navigating away from a wizard step that hosts a nested shell.

- **`layout` prop on `PathShell`** _(replaces `footerLayout`)_ — accepted values: `"auto"` (default), `"wizard"`, `"form"`, `"tabs"`. The new `"tabs"` value hides both the progress header and footer in a single prop.

- **`validateWhen` prop on `PathShell`** — when it becomes `true`, calls `validate()` on the engine. Bind to the outer snapshot's `hasAttemptedNext` when nesting a shell inside a wizard step.

- **`services` prop on `PathShell` + `usePathContext<TData, TServices>()`** — pass an arbitrary services object to all step components without prop-drilling. Access it as `usePathContext<TData, TServices>().services`.

- **`goToStep(stepId, options?)` / `goToStepChecked(stepId, options?)`** — both now accept `{ validateOnLeave: true }` to mark the departing step as attempted before navigating.

- **`steps`, `renderHeader`, `renderFooter` accept component references directly** — previously required an arrow function wrapper; component references now type-check correctly.

### Patch Changes

- Updated dependencies [431a268]
  - @daltonr/pathwrite-core@0.12.0

## 0.11.0

### Minor Changes

- Add `@daltonr/pathwrite-solid` — SolidJS adapter with `usePath()` composable, `PathShell` component, and `usePathContext()` hook. State is exposed as a `createSignal` accessor with `onCleanup` disposal.

### Patch Changes

- @daltonr/pathwrite-core@0.11.0
