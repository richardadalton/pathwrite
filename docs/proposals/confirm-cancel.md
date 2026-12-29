# Confirming a cancel

Design for N10 in `narrowing.md`. Status: **draft 2026-12-22**. Settled: the question belongs to the path definition and the asking to the shell; D1 (no change), D2 (a "yes" is for one specific run of a path), D4, D5 (only the shell's own Cancel buttons ask). D7 (a panel in the shell's footer asks by default). Left out: D3, D6. Nothing is open. Not part of the 1.0 gate, but worth settling before 1.0, because it is about losing a user's work.

---

## The problem

Since 0.17.0 a top-level cancel deletes the saved record (N2). One accidental press of Cancel loses the user's draft, and nothing built in lets an app ask first. `onCancel` runs after the cancel, so today an app must replace the whole footer to add one question.

### Back can do the same thing (changed 2026-12-29, see D1)

`previous()` cancels a top-level path when every step before the current one is skipped, and so deletes its saved record. Checked on 0.17.1, in two cases:

- **A step that is skipped once it is done,** such as a sign-in step with `shouldSkip: ({ data }) => !!data.userId`. The user signs in, moves on, and presses Back. The shell shows Back here.
- **A first step skipped from the start.** The shells hide Back, but an app that calls `previous()` itself reaches it.

A test asserts the behaviour ("cancels the path when all steps before current are skipped on previous"). See D1.

---

## The design

There are two separate things here, and they belong in different places.

| | Where | Why |
|---|---|---|
| **Whether cancelling this path needs a confirmation, and what to ask** | The path definition | It is a fact about the path, next to `onCancel`. It travels with a workflow shipped as a package, and each path, main or sub, decides for itself. |
| **How to ask** | The shell | It is UI. A definition is shared by every framework and by tests, so it cannot open a dialog. |

### In the path definition

```ts
const application: PathDefinition = {
  id: "application",
  confirmCancel: "Discard this application?",
  steps: [/* ... */],
};

const address: PathDefinition = {
  id: "address", // no confirmCancel: Cancel is immediate
  steps: [/* ... */],
};
```

```ts
/** The question a shell asks before Cancel cancels this path. Without it, Cancel is immediate. */
confirmCancel?: string;
```

Definitions already hold text for the user: titles, `fieldErrors` messages, guard reasons. This is one more, translated the same way.

The engine does not act on it. Like `title`, it is there for shells to read, through the snapshot: `snapshot.confirmCancel?: string` is the active path's question. Nothing is serialized, because the definition is supplied again on restore.

### In the shell

Nothing is required. A path with `confirmCancel` is protected in every shell: pressing Cancel swaps the footer for a panel that asks the question, the way the error panel already takes the footer's place.

> **Discard this application?** [Keep] [Discard]

- **Keep** brings the footer back. Escape does the same.
- **Discard** cancels the run. Like the footer's buttons, it is disabled while a navigation is in flight.
- **The panel belongs to its run.** If another run becomes active, or a navigation fails and the error panel is needed, the question is dropped, as if the user had pressed Keep. It is never left over.
- **The step stays on screen and editable.** Edits are part of the same run, so Discard still means what it said.
- **Labels:** `keepLabel` (default "Keep") and `discardLabel` (default "Discard"), beside `backLabel` and `nextLabel`. (Since then all of these have become one `labels` prop: `labels.keep`, `labels.discard`.)
- **Styling:** `.pw-shell__confirm` and its parts in `packages/shell.css`, on the existing custom properties. React Native uses its own styles, as it does for the error panel.
- **Accessibility:** a group labelled by the question. Focus moves to Keep, the harmless choice, when the panel appears, and back to Cancel after Keep. On React Native the question is also announced, because focus does not move by itself there. On iOS that needs `AccessibilityInfo`, the same gap `STRATEGY.md` records for the error panel (workstream 3), so both can be fixed together. Neither test suite can check what iOS really announces; that needs a check on a device or simulator.

An app that wants a dialog of its own supplies one, once, for the main path and every sub-path. The panel is then not used:

```tsx
<PathShell path={application} confirm={(message) => myDialog.ask(message)} />
```

```ts
confirm?: (message: string, snapshot: PathSnapshot) => boolean | Promise<boolean>;
```

The path's run is cancelled only if the answer is exactly `true`. `confirm` is never called for a path without `confirmCancel`.

Only the shell's own two Cancel buttons (wizard and form layout) ask. The `cancel` handed to a custom footer or a step cancels at once (D5).

### The identity of a run

Asking takes time, and the active path can change meanwhile. So a confirmation is never a bare yes or no. It is a yes or no **for one specific run of a path**, and it is applied only if that run is the active one.

`pathId` cannot say which run that is. A restarted application has the same `pathId`, and so does an "Add address" sub-path opened a second time. So the snapshot gains a field:

```ts
/** Identifies this run of the path. A new one is given each time a path or sub-path starts. */
runId: number;
```

- **New** for each `start()`, `restart()`, `startSubPath()` and `completionBehaviour: "reset"`.
- **Unchanged** by edits, navigation, errors, `retry()`, `suspend()`, and a sub-path opening and closing on top of the run.
- **Committed state,** like the rest of the snapshot. While a `start()` is pending over an old path, the snapshot still shows the old path and its `runId`.
- **Unique across engines** on the page (one counter for the module), so two engines' runs are never confused.
- **Not saved.** `exportState()` leaves it out, and an engine restored by `fromState()` gives each path on its stack a new one. It means nothing outside the page that made it, and should not be rendered: a server and a browser would disagree.

### Underneath

One function in core, next to `formatFieldKey` and `errorPhaseMessage`, and re-exported by each adapter:

```ts
confirmThenCancel(
  engine: PathEngine,
  confirm: (message: string, snapshot: PathSnapshot) => boolean | Promise<boolean>
): Promise<void>
```

It does this:

1. Take the snapshot. If it has no `confirmCancel`, call `engine.cancel()` and stop.
2. Remember its `runId`, and ask. Stop unless the answer is exactly `true`.
3. If that run is the active one, call `engine.cancel()`. Otherwise do nothing.

Step 3 compares and cancels without waiting in between, so nothing can change after the check. That is why no `cancelRun(id)` method is needed, and why `cancel()` takes no argument. (An argument would also break `onClick={cancel}`, which passes the click event.)

Every rule below lives there, once. The shell's own Cancel buttons always call it, passing the app's `confirm`, or one that shows the panel and resolves when a button is pressed. Core shows nothing itself. N6 is why: logic copied into six shells was missed in two of them.

`engine.cancel()` does not change, and never asks. Code that calls it (a logout, a timeout, a parent closing the wizard) must not wait on a dialog. An app with its own Cancel button can call `confirmThenCancel` with its own dialog.

---

## The rules

| Situation | What happens |
|---|---|
| The active path has no `confirmCancel` | Cancelled at once, as today. |
| Cancel pressed while a navigation is in flight, or after completion | Nothing is asked. `cancel()` would be dropped anyway. |
| Cancel pressed again on the same run while its question is open | No second question. The second call gets the first one's promise. |
| Cancel pressed on a different run while a question is open | Handled separately, by that run's own path. Each answer applies only to its own run. |
| `confirm` returns anything but `true` | Not cancelled. A forgotten `return` must not delete a draft. |
| `confirm` throws or rejects | Not cancelled, and the error is logged. |
| The user edits, or moves to another step of the same path, while the question is open | Cancelled on "yes". It is the same run. |
| A sub-path opens and closes again while an app's dialog is open | Cancelled on "yes". The run asked about is active again. (The panel is dropped when the sub-path opens.) |
| Another run is active when "yes" arrives: the path was restarted or replaced, or a sub-path has opened or ended | Ignored. The answer is used once; it does not wait for its run to come back. |
| The run asked about has already completed or been cancelled | Ignored. |
| A navigation is in flight when "yes" arrives | Not cancelled, because `cancel()` is dropped then. Pressing Cancel again asks again (D3). |

---

## Decisions

**D1. What Back does when every earlier step is skipped.** *Decided 2026-12-22: no change. Reversed 2026-12-29: Back stays put, because it is more consistent and simplifies the engine. What follows is the first decision.*
Making Back stay put was considered. It is not a common enough problem to justify changing the package. An app that meets it can guard the step after the skipped ones with `canMovePrevious`, which runs before Back looks for an earlier step. The confirmation does not cover it, because Back does not go through Cancel.

**D2. What a "yes" applies to.** *Agreed 2026-12-22: the run that was asked about, and nothing else.*
The first draft watched the engine's events and withdrew the question when any of a list of them happened. Comparing identities replaces the list with one check.

Two consequences, both accepted because the user did agree to discard that run:
- **"Save and come back later" while the dialog is open, then "yes".** Suspending keeps the run, so it is cancelled and its record deleted. A modal dialog makes this unreachable.
- **The shell unmounts while the dialog is open.** "Yes" still cancels the run on the engine it was asked about. If the app has meanwhile restored the same record into a new engine, that is a new run and stays open, but its saved record is gone until the next save. Apps should close the dialog when they unmount the shell.

**D3. "Yes" while a navigation is in flight.** *Left out.*
Waiting for the navigation and then cancelling was considered. It needs something to move the path while the dialog is up, which a modal dialog prevents, and nothing is lost: the user presses Cancel again. It can be added later without breaking anyone.

**D4. Sub-paths.** *Settled by putting `confirmCancel` in the definition.*
A sub-path is asked about if its own definition says so, with its own wording. There is no shell setting for sub-paths.

**D5. Cancel buttons the app writes itself.** *Decided 2026-12-22: they cancel directly.*
This covers a button inside a step, in a custom footer, or anywhere else. The app cannot add a question to the shell's button, which is why this feature exists. It can add one to its own: `if (await ask()) cancel()`. If `cancel` also asked by itself, an app that already does that would show two questions. The docs say so, and point to `confirmThenCancel` for an app that wants the path's own question.

**D6. Closing a stale dialog.** *Left out, 2026-12-22: the app closes its own dialog.*
If the run asked about ends while an app's dialog is up, a late answer is ignored (D2), so nothing is at risk; the dialog is only left over. The app opened it and can close it, comparing the current snapshot's `runId` with the one it was given if it needs to. Passing `confirm` an `AbortSignal` was considered, and can be added later without breaking anyone.

**D7. What asks when the app supplies no `confirm`.** *Decided 2026-12-22: a panel in the shell's footer.*
Considered and rejected:
- **The platform's dialog.** `window.confirm` cannot rename its buttons, so "Cancel" would mean "don't cancel". It returns `false` unseen in an iframe sandboxed without `allow-modals`, and `Alert.alert` does nothing in `react-native-web`; in both, Cancel would look broken.
- **A pop-up of our own.** It has to trap focus, block the page and be made accessible in six frameworks. The panel gets most of the benefit for much less, and the shells already have the pattern.
- **Cancelling anyway, or refusing.** The first deletes the draft the path asked to protect; the second leaves the user stuck.

The cost is a panel, its styles and its tests in six shells.

---

## Proof

- **`runId`:** a property on the shared scenarios: it changes exactly when a run starts, is never reused, and is the parent's again when a sub-path ends. A restored engine gets new ones, so the serialization properties compare snapshots without it.
- **`snapshot.confirmCancel`:** always the active path's own, through sub-paths and after a restore.
- **The helper:** an example test per row of the rules table, in core, including both cases where `pathId` alone would be fooled (a restart, and the same sub-path opened twice).
- **A property,** on the workstream 5 harness: for generated calls, answers and answer times, a run whose path has `confirmCancel` is cancelled through the helper only if the answer to the question about that run was `true`, and there is never more than one open question per run.
- **Every shell:** both Cancel buttons use the helper; the `cancel` given to a step and to a custom footer cancels at once and never asks; a path without `confirmCancel` cancels at once and never calls `confirm`; a parent and a sub-path each get their own question; with no `confirm`, the panel replaces the footer, Keep restores it, Discard cancels, and Escape keeps; the panel goes when its run is no longer active; focus moves to Keep and back to Cancel; with `confirm`, the panel never appears; an answer after an engine swap never cancels the new engine's path. Written once in `test-utils/` and run by all six drivers, as P1 and P2 are, plus Keep and Discard pressed on real React Native.
- **Planted defects,** five runs each: accept any truthy answer; skip the run check; compare `pathId` instead of `runId`; keep the same `runId` across a restart; ask with the parent's question in a sub-path; ask on every press; one shell's second button calling `cancel()` directly; a panel that outlives its run; Keep and Discard swapped.

---

## Order of work

1. `snapshot.runId` and `confirmCancel` on the definition and snapshot, then `confirmThenCancel`, in core, with their tests and properties.
2. The six shells: the panel, its styles, `confirm`, `keepLabel` and `discardLabel`, and the shared shell test, written first.
3. Docs: `confirmCancel`, `runId` and the helper in the core API reference; the panel and its props in each framework's guide and README; its classes in the shell CSS reference; a recipe in the persistence chapter.
4. Use it in the storage demos, where a lost draft matters most.
5. A minor changeset for core and the six adapters.

**Releases.** 0.18.0. Nothing breaks: a path without `confirmCancel` behaves as it does today. The 1.0 gate asks for one release cycle with no regression introduced by its own fixes, so 0.18.0 would start that cycle again.

## Out of scope

- A pop-up dialog of our own (D7).
- Asking only when something has been typed. `confirmCancel` could later also accept a function of the data.
- Undo after a cancel. Restoring a deleted record is a store feature, and does not depend on this.
- Confirming `restart()`. "Start over" appears only once a path has completed; an app that offers it elsewhere draws its own button.
