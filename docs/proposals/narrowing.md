# Narrow what serves no one

A proposal to remove or narrow nine behaviours before 1.0, and add one (N10) that the new N2 default makes necessary; N10 is deferred and open (see N10). Status: **approved 2026-12-22**: done before workstream 5 (D3); N2 with `"discard"` as the default; N10 added; N4 dropped; N3 removes the field after a first pass that kept it (see each). The rest as recommended.

This is not one of the workstreams in `STRATEGY.md`. If approved, it becomes workstream 11 and runs before workstream 5. It changes what workstream 5 tests (the retry cause, `suspend()`), so doing it first means that suite is written once.

---

## The pattern

Under the `onComplete` strategy, `flush()` saves a resumable mid-path record. Nothing needs that record: the strategy's documentation says it is "for audit purposes, not to enable resumption". The record still caused two defects:

- A `flush()` in flight at completion overwrote the audit record, and the next session submitted twice. 0.16.3 fixed this by ordering the writes.
- If the audit write fails, the mid-path record stays, and the next session submits twice. This is still open.

Both were handled by adding machinery around the write instead of asking why the write happened. Workstream 4 did that too: its D4 called the write "documented behaviour". It is not documented; `flush()` was written as one rule for every strategy (`141af41b`), and `onComplete` was never considered.

The question asked of the rest of the code: where else did a behaviour do little or nothing for some of its uses, cause defects, and get worked around instead of narrowed?

Before 1.0 is the cheapest time to narrow these. Five of the nine change behaviour or remove API, which a 0.x minor release allows and a 1.x release would not. Two of them have each caused a double submission already (N1, N4).

---

## How these were found

- **The store:** read in full.
- **The engine and the six adapters:** two read-only audits. Each traced every flag, counter, guard and special case back through `git log -S` and `git show` to the change that introduced it and the fixes that followed.
- **Checking:** every commit cited below exists, and each claim about current code was checked against it.

Complexity that any design would need is not on the list. Checked and kept:

- **Engine:** the generation counter, the busy/pending model and commit, and the normalisation in `fromState`.
- **Store:** the queue and its session counter.
- **Adapters:**
  - adopting an engine prop that arrives after mount;
  - Solid's step memo;
  - refreshing the snapshot on every event;
  - the Svelte camelCase warning;
  - the StepChoice fallback, already removed.

Considered and not proposed: `debounceMs` applies to every strategy, though its JSDoc says it is "only useful with `onEveryChange`". It is wasted under the other strategies, but no fix has had to work around it.

---

## The nine

Each item gives what the behaviour is for, who it serves, what it has cost, the recommendation, and what it breaks.

### N1. `flush()` under `onComplete` saves mid-path state (store)

**What it does.** `flush()` writes the engine's current state whenever anything changed since the last save, under every strategy (`packages/store/src/index.ts`, `observer.flush`). Under `onComplete` that is a resumable record, which is the one thing the strategy says it does not produce.

**Who it serves.** No one by design. An app that called `flush()` on `beforeunload` under `onComplete` gets resumption by accident, against the docs.

**What it cost.**
- `294dd810` (0.16.3): the audit record was queued behind an in-flight `flush()` so it would land last.
- **Still open:** if the audit write fails, the mid-path record stays and is resumed, and the user can submit twice.

**Recommendation.** Under `onComplete`, `flush()` waits for queued writes to land but writes nothing itself.
- A failed audit write then leaves no resumable record: the next session starts fresh, or finds an older audit record and also starts fresh.
- The 0.16.3 ordering stays, because it still orders everything else.
- This reverses workstream 4's D4.
- The alternative, if this is rejected, is to retry the audit save once and then do a checked delete (load, compare, delete). That narrows the gap but cannot close it when the store is unreachable.

**Breaks.** An app using `onComplete` plus `flush()` to get resumption. The fix for that app is to use `onNext`.

### N2. A top-level `cancel()` keeps the saved record (store)

**What it does.** The observer ignores `cancelled`, so the next session resumes the path the user cancelled. Nothing in the docs says whether that is intended.

**Who it serves.** Apps whose Cancel means "close for now". For apps whose Cancel means "discard", it is surprising, and it keeps data the user thought they had thrown away.

**Recommendation.** Add `cancelBehaviour: "discard" | "keep"` to `persistence()`, defaulting to `"discard"`, which deletes the record through the queue like the completion delete. Unlike completion, there is no tombstone if that delete fails: a cancelled path is safe to resume, and resuming it submits nothing.

**Breaks.** Apps that rely on resuming after Cancel. They opt back in with `"keep"`.

### N3. Every snapshot runs the Next guard to fill `canMoveNext` (core, adapters, docs): removed, 2026-12-22

**Decided, after a first pass: option (a), remove it.** The first pass kept the field and fixed how it was taught (below). Asked what it was then for, the honest answer was little: none of the shells read it; a hint reads better from `fieldErrors`, and a guard's reason exists only after an attempt; the demo suites' oracle reads better as "call `next()` and see whether the step changed", which also covers async guards. Keeping it still ran every synchronous Next guard on every snapshot (every keystroke), before `onEnter` on first entry, and its name kept inviting a disabled Next. 0.17.0 already breaks, so it went: the field, `evaluateCanMoveNextSync`, and the warning's `canMoveNext` case; the tests now assert what `next()` does, and a new test shows a synchronous guard never runs outside navigation. `canMovePrevious` stays (the shells disable Back on it); that it hides a guard's reason the same way is an open item.

The first pass, which the removal kept the docs half of:

**Option (b), keep `canMoveNext`.** Two parts of the premise were wrong. Two demo property suites read it, as an oracle for walking a path until a step blocks (`apps/demo-path-tests/test/demo-paths.properties.test.ts:38`, the job-application workflow's at line 365), and the audit had searched source files only. And removing it would not remove the async-guard machinery: `canMovePrevious` (the shells' Back button) and `fieldErrors` go through the same evaluation, so the cache, the try/catch and the warning stay; removal deleted one seven-line function. For synchronous guards the field is accurate and useful, as a hint or a test oracle. The harm was in how it was taught. Done instead:

- Every example that disabled Next on it now disables Next only while a navigation is pending; `first-path.md`'s claim that the shell keeps Next disabled is corrected; the navigation guide's new "Keep Next pressable" section says why, and how to build "disabled until valid" on `fieldErrors` with `validateWhen`.
- The JSDoc and the reference say what it is: a synchronous view, `true` for an async guard, not a gate.
- An async `canMoveNext` no longer warns (it is correct use). The warning stays for an async `canMovePrevious` and names it.

Not done: an explicit async preview (`checkNext()`), until someone needs one.

The original analysis, for reference:

**What it does.** `snapshot()` calls the step's `canMoveNext` (or derives it from `fieldErrors`) synchronously on every snapshot (`packages/core/src/index.ts:1328`).

**Who it serves.** `bff46feb` (2026-03-20) added it so the shells could disable Next. Two days later `c7b91bcb` stopped the shells doing that, because Next has to stay pressable for the user to see why they can't move on. No shell and no demo reads `canMoveNext` today. For async guards, which the `GuardResult` JSDoc example uses, the value is always `true`, so it says nothing.

**What it cost.**
- `ca29dee6`: guards ran before `onEnter`, threw, and blanked the UI. Fixed with a try/catch and a warning.
- `baf03448`: an async guard calling an API ran on every keystroke and its result was thrown away. Fixed with:
  - the `_knownAsyncFns` WeakSet;
  - a swallowed rejection;
  - the "Async guard detected" warning, which now fires for correct use of a supported feature.
- `21bfe449`: React Native still disabled Next on it, so users could never attempt the step.
- The docs still teach disabling Next on it, the pattern `21bfe449` called a bug:
  - `docs/developer-guide/04-navigation.md:115, 188`
  - `docs/developer-guide/05-async.md:68, 129`
  - `docs/getting-started/first-path.md:286`
  - `docs/getting-started/frameworks/svelte.md:174`
  - `docs/getting-started/frameworks/angular.md:394`
  - `packages/svelte-adapter/README.md:137`
  - the JSDoc at `packages/angular-adapter/src/shell.ts:121` and `packages/svelte-adapter/src/index.svelte.ts:156`

  `first-path.md:234` says "the shell keeps the button disabled", which is false.

**Recommendation.** Remove `canMoveNext` from `PathSnapshot` and fix the docs to show a pressable Next that surfaces errors.
- `snapshot.fieldErrors` stays, and is what a custom footer should read for a hint.
- `canMovePrevious` stays, because the shells use it for Back, and the async-guard cache stays with it.
- A removed field is a compile error in a TypeScript app, which is better than keeping it with a changed meaning.

**Breaks.** Custom footers that read `snapshot.canMoveNext`. None of the shells or demos do.

### N4. `suspend()` changes engine state (core): dropped 2026-12-22

**Dropped, because the premise was wrong.** Every shell's error panel offers "Save and come back later" when the store is configured, and it calls `suspend()`. No shell or demo listens for `suspended`, so clearing the error is the button's only visible effect; the async guide documents it ("so the shell drops its error panel"). Without the state change, the button would do nothing visible. The guard and the extra emit are legitimate: the emit is the rule that every state change emits, and the guard stops real defects (a navigation landing after a suspend; a completed path made submittable again).

**Open, separate from narrowing:** the button says "Save", but `suspend()` saves only under `onEveryChange`, the one strategy that saves on the `stateChanged` it emits. Under the default `onNext` it saves nothing new. Either the observer saves on `suspended`, or the label changes.

The original analysis, for reference:

**What it does.** `suspend()` exists to emit `suspended` so the app can dismiss its UI. It also clears the error and the stored retry and sets status to `idle` (`packages/core/src/index.ts:1088`).

**Who it serves.** An app that keeps the same engine in memory after "Come back later" and expects the error panel gone. A restored engine already gets `"error"` normalised to `"idle"` by `fromState`.

**What it cost.**
- `80860fcb`: suspending a completed path turned it back to `idle`, so a later Next ran `onComplete` again, a double submission. Separately, suspending mid-navigation let that navigation land on a "suspended" engine. Fixed with a guard.
- `bc41fd99`: because it changes the snapshot, it now has to emit `stateChanged("suspend")`, or the shells kept showing the error. Under `onEveryChange` that event also triggers a save.

**Recommendation.** `suspend()` only emits `suspended`, and the guard and the extra emit go. An app still holding the engine keeps its retry, which is arguably better: "Try again" still works when the user returns.

**Breaks.** An app that relies on `suspend()` to clear the error panel on a live engine.

### N5. The `"retry"` state-change cause (core)

**What it does.** `retry()` re-runs the stored navigation with cause `"retry"` (`packages/core/src/index.ts:1049`).

**Who it serves.** No one. It was in the type from `535a3428` and first emitted by `940693bd` because the type listed it. Nothing in any package or demo reads `cause === "retry"`.

**What it cost.** Under the committed-snapshot model, a retried `next()` committed with cause `"retry"`. `onNext` saves only on `"next"`, so the user landed on the new step with nothing saved. `a5d90cb0` (0.16.0) fixed that by threading a second `commitCause` parameter through `_navigate` and every retry closure (`:1444-1485`).

**Recommendation.** Drop `"retry"` from `StateChangeCause`. A retry emits the original action's cause throughout, and `commitCause` goes. `snapshot.error.retryCount` already says a retry is happening.

**Breaks.** The type member, here and in the Angular adapter's copy (`packages/angular-adapter/src/index.ts:204`), and the tests that assert the `"retry"` phase sequence.

### N6. `validateWhen` pushes a sticky flag into the engine (adapters): done, 2026-12-22

**Done as recommended,** with one choice made: the context carries the derived `showErrors` (`hasAttemptedNext || hasValidated || validateWhen`), not the raw prop, so a step component reads one value instead of repeating the formula. The shells' summary and blocking error read it too, and so do React's `useField` and `FieldError`. Removed in all six shells: the effect (or watcher, or `ngOnChanges` branch) that called `validate()`, the ref, the re-apply after `start()` and after a restore. The tests found one more defect the re-apply had never covered: with an `engine` prop started after mount, `validate()` ran before there was a path and `validateWhen` was lost. Angular's shell writes the input into a `validateWhen` signal on the facade, the way it sets `services`; the facade's `showErrors` is computed from it. The five nested demos read the context value. `hasValidated` stays in the exported state, for apps that call `validate()`.

### N6. `validateWhen` pushes a sticky flag into the engine (adapters)

**What it does.** The `validateWhen` prop says "show errors now". Each shell's effect turns it into an engine call, `validate()`, which sets `hasValidated`. Starting the path resets the flag, it is ignored while pending or completed, and it is never cleared when the prop goes false.

**Who it serves.** Nested tabbed shells (`2775c3f6`), so an inner step shows its errors when the outer step is attempted.

**What it cost.**
- `ce8e1bc4`: `validate()` did nothing in error status.
- `449dae57`: the value was lost at mount. Fixed with a ref plus a re-apply after start:
  - React: `packages/react-adapter/src/index.ts:702-736`
  - React Native: `packages/react-native-adapter/src/index.tsx:529-559`
  - Angular: `packages/angular-adapter/src/shell.ts:592, 613-620`
  - Vue: `packages/vue-adapter/src/index.ts:394-400`
- `63f7ccce`: the same re-apply had to be added again in Solid and Svelte.
- `2a7560c6`: `hasValidated` was added to the exported state, partly so a `restoreKey` remount keeps it.

**Recommendation.** Make `validateWhen` a render input. The shell passes it down through its context. Step components and the field helpers show errors when `hasAttemptedNext || hasValidated || validateWhen`. `validate()` and `hasValidated` stay for apps that call them directly; the shells stop calling them.

**Breaks.** A step component that reads `snapshot.hasValidated` to honour `validateWhen` must read the context value instead. The four nested demos do this and would be updated.

### N7. The pre-0.13 `restoreKey` restore branch (adapters): done, 2026-12-22

**Done as recommended,** in all six shells: the shell writes `{ data, serializedState }`, typed by a new `RestoreKeyValue<TData>` in core (re-exported by every adapter) so the outer data type and the shells agree, and the start-then-`goToStep` branch is gone; with no usable stored state the shell starts from `initialData`. That includes a state `fromState()` rejects because the definition changed, which the legacy branch used to catch by restoring the stored data at the stored step; it now starts fresh, as `restoreOrStart()` does. The write skips a `stateChanged` with no exportable state rather than storing `serializedState: null`. One defect found on the way: four nested demos' completion screens read `details` as the inner data, so their laptop and permissions were always empty; they read `details.data` now.

### N7. The pre-0.13 `restoreKey` restore branch (adapters)

**What it does.** All six shells keep the original restore path for "stored values from older versions": start, then `goToStep`. For example, `packages/react-adapter/src/index.ts:723-733`.

**Who it serves.** Only values written by 0.12.0 (published 2026-04-01). That branch is the behaviour `42cbd0aa` fixed in 0.13.0: it replays hooks and loses the visited and attempted state.

**Also.** The stored value spreads the whole derived snapshot alongside `serializedState`, so the inner path's data is stored twice.

**Recommendation.** Remove the legacy branch, and store `{ data, serializedState }` only.

**Breaks.** Restoring outer state persisted by 0.12.0, which then starts the inner path fresh, and anything reading derived fields from `data[restoreKey]`. The demos read only `data`.

### N8. Starting a navigation clears the error before knowing it will move (core)

**What it does.** `_beginNavigation()` (`61a94d49`) clears `_error` and the pending retry before the caller knows whether the call navigates.

**What it cost.** `0a0ada25`: `previous()` on the first top-level step, a documented no-op, silently threw away "Try again". It was fixed by special-casing `previous()` (`packages/core/src/index.ts:993-1001`).

**Recommendation.** Clear the error in `_navigate` once the navigation actually starts. That covers every no-op path, not only that one, and the special case goes.

**Breaks.** Nothing intended.

### N9. The tombstone after a failed completion delete keeps all the data (store)

**What it does.** The completion delete exists so a finished path's data does not stay in storage; the `finished` latch's own comment says leaving it there is the problem. When the delete fails, the fallback `completed` record is written with the full final data (`packages/store/src/index.ts:388`).

**Who it serves.** No one. `restoreOrStart` never reads a completed record's data; it starts fresh.

**Recommendation.** Write the tombstone with empty `data` and an empty `pathStack`, keeping only what makes it a valid `SerializedPathState`. The `onComplete` audit record keeps its data, because there the data is the point.

**Breaks.** Nothing that uses the documented API.

---

### N10. A way to confirm a cancel (adapters), added 2026-12-22: deferred, open

**Now drafted in `confirm-cancel.md`**, which puts the question in the path definition and only the dialog in the shell, rather than the shell prop recommended below. Deferred, 2026-12-22, and still needed. Cancel discards the saved record by default (N2), and that stays the default. But until this lands, an accidental press of Cancel loses the user's draft, with no built-in way to ask first. We need a good solution, not a quick one; it is open, not dropped.

What a good solution has to settle, found when the work was about to start:

- **Where it lives.** The recommendation below puts a prop in each of the six shells. That is the pattern that cost us in N6, where a re-apply after `start()` was missed in two shells and fixed later. The shells' part is one line; the hard part is around the question, and six copies would drift there. A shared helper in core (`formatFieldKey` and `errorPhaseMessage` are precedent), such as `confirmThenCancel(engine, confirm)`, with each shell wiring it, keeps that in one place.
- **Not in the engine.** Asking is a UI act, and `cancel()` is also called from code (a logout, a timeout, a parent closing the wizard), which must not wait on a dialog. A `canCancel` on the definition would block those too.
- **The edges.** A second press while the dialog is open; the path completing, failing or being swapped for another engine before the answer (a late "yes" must not cancel whatever is running then: the engine's generation counter can tell); a `confirm` that throws (treat as "don't cancel", and log it); whether Cancel can be pressed while a navigation is pending.
- **Custom footers.** The `cancel` action the shells hand to `renderFooter` and its equivalents should go through the same confirmation, or apps with their own footer have to rebuild it.
- **Proof.** Unit tests on the helper for each edge; a test per shell that its button and its footer action both use it; a parity property that the six shells cancel, or don't, alike for the same answers.

The original recommendation, for reference:

**Why.** N2 makes Cancel discard the saved record by default, so an accidental press now costs the user their draft. Nothing built in lets an app ask first: `onCancel` runs after the cancel. Today an app has to replace the whole footer (`renderFooter`, the `#footer` slot, the `footer` snippet, the Angular footer template) or hide the shell's Cancel and draw its own, rebuilding Back, Next and the busy state to add one question.

**Recommendation.** A shell prop, `confirmCancel?: (snapshot) => boolean | Promise<boolean>`, in all six shells. The default footer's Cancel button awaits it and calls `cancel()` only on `true`; the app supplies the dialog, so it matches the app's UI. `engine.cancel()` stays synchronous, and the engine does not change. A property in the adapter parity suite keeps the six shells alike.

**Not recommended:** a `canCancel` hook on the path definition. It would also cover headless apps and custom footers, but top-level `cancel()` is synchronous, so it would become a pending navigation with its own phase, which ripples into the snapshot model and workstream 5. Headless apps already decide when to call `cancel()`.

**Breaks.** Nothing; it is new and optional.

---

## Decisions needed

**N1–N9.** Accept, reject, or change each recommendation above.

**D1. One release or several.**
*Recommendation:* one 0.17.0 minor release, so the five behaviour changes (N1, N2, N3, N4, N6) and the two removals (N5, N7) come with one set of migration notes. N8 and N9 change no documented behaviour and could ship in a 0.16.4 patch first if wanted, but there is no urgency.

**D2. How each change is proven.**
*Recommendation:* as in workstreams 1–4.
- Every change gets an example test that fails before it, run and recorded.
- The property suites that cover the area are updated to state the new behaviour:
  - **Store harness:** under `onComplete`, no write before completion except the audit record; after a top-level cancel under `"discard"`, the next session starts fresh.
  - **Core properties:** no `"retry"` cause is ever emitted, and `suspend()` never changes the snapshot.
  - **Adapter parity suite:** `validateWhen` through each shell.
- Workstream 4's example "a flush() in flight at completion lands before the audit record" (`packages/store/test/index.test.ts:626`) is rewritten, because it encodes N1's write as legitimate.

**D3. Order relative to workstream 5.**
*Recommendation:* this first. Workstream 5's interleaving property would otherwise be written against `"retry"` causes and a state-changing `suspend()`, then rewritten.

---

## Order of work

On a branch, as one pull request, one commit per item, each with its example test and changeset:

1. **Store:** N1, N9, then N2 (the new option).
2. **Core:** N8, N5, N4, then N3 (the snapshot field and its docs).
3. **Adapters:** N6, then N7, then N10, in all six shells. N6 and N7 are done; N10 is deferred and open.
4. **Docs:**
   - the persistence guide (`flush()` under `onComplete`, `cancelBehaviour`, the tombstone);
   - the navigation and async chapters, the getting-started guide and the framework guides (a pressable Next);
   - the shells' `validateWhen` and `restoreKey` sections.
5. **`STRATEGY.md`:** add workstream 11 and record the results.

Then `prepublish:check` and `smoke:demos`, and release 0.17.0.

---

## Risks

- **Users of the removed API.** `canMoveNext` in custom footers, `"retry"` in observers, `suspend()` as an error reset. Each is listed in the 0.17.0 notes with its replacement. The removals are compile errors in a TypeScript app, not silent changes.
- **N2 changes a default.** An app that relied on resuming after Cancel loses saved work silently until it sets `"keep"`. This is the strongest argument for defaulting to `"keep"` instead; the recommendation stays `"discard"`, because that is what Cancel means in most forms.
- **N6 touches all six shells.** The adapter parity suite from workstream 2 is what catches drift; it runs over the new behaviour before the old code is removed.

---

## Out of scope

- **Multi-tab and multi-user writes to one key**, including the case where a completion delete removes another tab's work (`docs/proposals/multi-user-sync-spec.md`).
- **Server-side protection against a second submission.** The persistence guide should say that only the server can fully prevent one, whatever the client does; that note goes in with N1's docs.
- **`debounceMs` under strategies other than `onEveryChange`** (see above).
