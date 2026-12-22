# Concurrency: what happens when calls overlap

Implementation plan for workstream 5 in `STRATEGY.md`, the last one in the 1.0 gate. Status: **approved 2026-12-22** (D1–D6 as recommended). **Implemented**, with B1–B7 fixed and C1–C6 passing.

---

## The problem

The engine lets calls overlap. A user double-clicks Next, a prop change calls `start()` during a slow guard, a subscriber calls `setData()` from inside an event. The busy flag and the generation counter handle this, each added to fix a real race, and only example tests cover them. The workstream 1 harness awaits every action before the next, so it never overlaps two.

`STRATEGY.md` asks that the engine always settles and that "the last committed navigation is never silently lost". The second half is too loose to test: the engine drops some calls on purpose. This document states the rules exactly, then the properties that hold the engine to them.

---

## The rules today

What a call does while a navigation is in flight (`pending !== null`):

| Call | Effect |
|---|---|
| `next`, `previous`, `goToStep`, `goToStepChecked`, `startSubPath`, `cancel`, `retry` | **Dropped.** Resolves at once, changes nothing, runs no hook, emits nothing. |
| `validate`, `suspend` | **Dropped**, likewise. |
| `start`, `restart` | **Supersede.** The navigation in flight is abandoned and commits nothing. |
| `setData`, `resetStep` | **Applied at once** to committed data. At the commit, a key a hook patched wins. |
| `snapshot`, `exportState` | Read committed state. |
| `settled` | Waits for whatever is in flight, including a `start` that supersedes it. |

One window differs. During the very first `start()`, while an async `shouldSkip` runs, there is no path yet: `snapshot()` is `null`, and calls that need a path fail with "No active path."

So "never silently lost" becomes: **a navigation the engine accepts ends in exactly one of four ways: it commits, it is blocked, it fails with an error, or a later `start()` or `restart()` supersedes it.**

---

## What is already broken

Reading the engine against those rules turned up seven suspects. Each was reproduced on 0.17.0's source with a throwaway script on 2026-12-22. Each has an example test that failed before its fix.

| # | Defect | Observed |
|---|---|---|
| B1 | **An abandoned navigation still runs `onEnter`.** After a stale async `shouldSkip`, `skipSteps` returns early but `nextOp` carries on into `enterStep`. `previousOp` and `startSubPathOp` have the same shape. The property then showed it needs no `shouldSkip` at all: a `restart()` straight after the call is enough, because the caller of `skipSteps` never re-checks. | `restart()` during `a2.shouldSkip`: `a2.onEnter` ran, although `shouldSkip` returned `true`. Its patch was discarded; its side effects were not. |
| B2 | **A superseding call from a subscriber does not stop the hook about to run.** `phase()` checks for staleness before it emits, not after. | `restart()` from the `validating` event: the old guard ran anyway. |
| B3 | **`start()` from a subscriber during another `start()` runs both.** The outer call reads the generation after the inner one has bumped it, so neither is stale. | Both paths entered. The earlier call, A, ended on screen, but `restart()` then started B. |
| B4 | **`settled()` can hang.** When `previous()` finds every earlier step skipped, it cancels the path. If `onCancel` then rejects, the waiters are never released. | `previous()` rejected; `settled()` never resolved. |
| B5 | **Subscribers can end on an old snapshot.** An event emitted from inside a subscriber reaches later subscribers before the event that caused it. The same fault puts `completed` or `suspended` after the start of a new path, when a subscriber restarts from the `stateChanged` just before it. | The first subscriber called `setData("x", 1)`. The second last received `{}`; the engine held `{ x: 1 }`. |
| B6 | **`resetStep()` discards what was typed during the navigation.** The new step's entry data comes from the draft, taken before the `setData`. | Typed `x: 7` during a slow `onEnter`: committed as 7, `isDirty` was `true`, and `resetStep()` put back 0. |
| B7 | **An async guard that reads `snapshot()` recurses until the stack overflows.** Known, in `feedback/backlog.md`. 0.17.0 removed the `canMoveNext` route; `canMovePrevious` remains. `fieldErrors` had the same fault, confirmed by a test before it was fixed. | One `next()` onto the step called the guard 1,719 times. Under Vitest it killed the worker process, so it is not only noise. |

B5 matters most. All six adapters use the snapshot an event carries, so an app subscriber registered before the adapter could leave the UI out of date until the next event. That follows from the adapter code; it has not been reproduced in an adapter.

Also observed, but a question rather than a clear defect (D4): `setData()` during `onComplete` leaves the completed snapshot showing `x: 7` while `onComplete` and the `completed` event got `x: 0`.

Two behaviours checked out. A superseded hook that never resolves does not stop the engine settling. And with `completionBehaviour: "reset"`, a `completed` subscriber that starts another path gets that path, entered once.

---

## Decisions

**D1. Overlapping navigations: drop or queue?**
*Recommend: keep dropping.* It is documented, and it is what a double-click needs: a queue would advance two steps.

**D2. Should `cancel()` interrupt a navigation in flight?** Today it is dropped, and the React shell disables Cancel meanwhile. The cost is that a user stuck behind a hung guard cannot leave; only `start()` or `restart()` gets out.
*Recommend: keep it dropped for 1.0.* A hook in flight may already have submitted something. Allowing it later would change behaviour, so this is worth a deliberate yes.

**D3. Event order when a subscriber acts (B5).**
(a) Queue: an event emitted during delivery waits until every subscriber has had the current one.
(b) Leave the order alone and have adapters re-read the engine on every event. That re-runs guards and `fieldErrors`, and does nothing for the store or an app's own subscribers.
*Recommend (a).* The visible change is that when a subscriber calls `setData()`, the resulting event arrives after that call returns, not during it. While an event is being delivered, a pulled snapshot may therefore be newer than the event's, so I1 is claimed only once delivery has finished. Where the engine emits two events together (`stateChanged` with cause `"complete"` then `completed`, and cause `"suspend"` then `suspended`), it must queue both at once. Today a `restart()` from the first puts `completed` after the new path's start.

**D4. `setData()` while `onComplete` runs.**
(a) Commit the data `onComplete` was given, so the snapshot, the event and the submission agree. The late edit is dropped.
(b) Keep today's behaviour and document it.
*Recommend (a).* A completed screen should not show a value that was never submitted. If `onComplete` fails, nothing commits and the edit stays. This is the one exception to "`setData` is never lost".
*Consequence, seen while writing the tests:* `onComplete` is given the data as it was when the final `next()` began. An edit made earlier in that same `next()`, while the last step's guard or `onLeave` runs, is not submitted today, and under (a) it is dropped from the screen too.

**D5. What `resetStep()` returns to (B6).**
*Recommend: the data the step was committed with, before its `onEnter` patch.* An edit made in flight is carried into the entry data, so the new step starts clean and reset keeps the edit.

**D6. The promise from a superseded call.** It resolves when its own abandoned hook finishes, so it never resolves if the hook hangs.
*Recommend: leave it, and document `settled()` as the way to wait for the engine.*

---

## The properties

New file: `packages/core/test/concurrency.properties.test.ts`.

- **C1, it settles.** Once the hooks of the newest navigation have finished, `pending` is `null`, `status` is `idle`, `completed` or `error`, and every `settled()` promise has resolved. Hooks of superseded navigations may stay unresolved.
- **C2, a dropped call does nothing.** No event, no hook, no change to `exportState()` or the snapshot.
- **C3, an accepted navigation is not lost.** The final state equals that of a second engine given only the accepted actions, one at a time, each awaited.
- **C4, a superseded call is silent.** After `start()` or `restart()` is called, an earlier call emits nothing, patches nothing and begins no further hook.
- **C5, an edit is not lost.** A `setData` made in flight is in committed data afterwards unless a hook patched that key, a later edit or reset replaced it, its path ended or was superseded, or D4 applies. It also survives `resetStep()` on the step the navigation entered (D5).
- **C6, everyone ends up to date.** Once delivery finishes, the last snapshot each subscriber received equals `engine.snapshot()`, whatever other subscribers did.

C3 is the strongest, because the oracle is the engine without overlap, already covered by workstream 1. It needs two restrictions:

- Runs for C3 leave out `setData` and `resetStep`. An overlapping edit has no single equivalent place in a serial order; C5 covers edits.
- "Fail once" must count from the latest `start`, not across the whole run, or an abandoned hook uses up a failure the oracle still expects.

### The harness

It extends `test-utils/scenarios.ts`:

- **Calls overlap.** Actions are issued without awaiting. The existing `pause` hook holds each async callback, and generated operations (call, flush, release one) decide the order, which fast-check can shrink. This replaced the planned use of fast-check's scheduler: it also puts calls, not just releases, at chosen points.
- **Every hook and event is traced to its call**, through `AsyncLocalStorage`, which is what lets C4 name the call that should have been silent. To see an event when it is emitted rather than delivered, the harness wraps the private `emit`, and fails loudly if it moves.
- **Some superseded hooks never resolve.**
- **Subscribers act.** One generated subscriber issues an action from inside an event. B2, B3 and B5 need this.
- **Steps really skip.** The generator only has `shouldSkip` returning `false`; B4 needs `true`, and an `onCancel` that can reject. These are opt-in, so the workstream 1, 2 and 4 suites generate what they do now.

### Proof

1. **Red first.** Run C1–C6 on the unfixed engine and record which fail. B1 and B2 should fail C4, B3 should fail C3 or C4, B4 should fail C1, B5 should fail C6 and B6 should fail C5. If one does not, the generator is not reaching it, and that is fixed before the engine is.
2. **B7** gets its own example test. It is a re-entry bug, not an interleaving.
3. **Planted defects**, five runs each: remove the busy check; do not bump the generation; skip the staleness check in the failure path; replace data at commit instead of merging it; release no `settled()` waiters on failure; deliver nested events immediately.
4. **Reach counters**, asserted: dropped calls, supersessions in each phase, edits in flight, subscriber actions, hung hooks, real skips.

---

### Red runs, 2026-12-22

Five runs on the unfixed engine, 2,000 generated runs per property:

| Property | Failed | Defects behind it |
|---|---|---|
| C1 | 5 of 5 | B4 |
| C2 | 0 of 5 | none known |
| C3 | 3 of 5 | B3 |
| C4 | 5 of 5 | B1, B2, B3, B5 |
| C5 | 5 of 5 | B6, D4 |
| C6 | 5 of 5 | B5 |

All ten examples (B1–B7, two more for B5, and D4) failed in all five.

**Red for the right reason.** The fixes were prototyped in a scratch copy, not in this repository. With all of them the whole file passes, including five seeds at 8,000 runs per property. Leaving out one fix at a time turned the property in the table red, and nothing unrelated. B7 has only its example.

**First pass at planted defects**, one run each on that prototype, to show that C2 and C3 can fail:

| Planted defect | Caught by |
|---|---|
| Busy check removed everywhere | C2, C3, C5, C6 |
| Busy check removed from `next()` only | C2, C3, C6 |
| Generation not bumped | C1–C5 |
| No staleness check in the failure path | C3, C4 |
| Data replaced at commit, not merged | C5 |
| No `settled()` release on failure | C1 |
| An accepted `goToStep` commits nothing | C3 |

### Planted defects on the finished engine, 2026-12-22

Five runs each at 2,000 generated runs per property. The unplanted control passed all five.

| Planted defect | Caught by |
|---|---|
| Busy check removed everywhere | C2, C3, C5 5 of 5; C6 3 of 5 |
| Busy check removed from `next()` only | C2, C3, C6 5 of 5 |
| Generation not bumped | C1–C5 5 of 5; C6 2 of 5 |
| No staleness check in the failure path | C3, C4 5 of 5 |
| No staleness check before a hook (`assertLive`) | C4 5 of 5 |
| No staleness check after a phase event | C4 5 of 5 |
| A superseded `start()` goes on regardless | C4 5 of 5; C3 3 of 5 |
| Data replaced at commit, not merged | C5 5 of 5 |
| In-flight edits not carried into the new step's entry data | C5 5 of 5 |
| Completion merges late edits | C5 5 of 5 |
| No `settled()` release on failure | C1 5 of 5 |
| Nested events delivered immediately | C6 5 of 5 |

### What the fixes look like

- **B1.** The check sits at the top of each function that runs a hook (`assertLive`), not after each await, so no caller can forget it.
- **B6.** Edits are carried only when the navigation moved to another step. On a root path's first step, which is on screen while its `onEnter` runs, `resetStep()` still undoes them.
- **B5.** No change was needed in the store or any adapter; their suites pass as they were.

---

## Order of work

On the `concurrency` branch, as one pull request.

1. Agree D1–D6. **Done.**
2. The harness and C1–C6, with the red runs recorded here. **Done.**
3. Fix B1–B4: re-check for staleness after every emit, and in the caller after every await; claim the generation in `start()` before anything is emitted; release waiters whatever `onCancel` does.
4. Fix B5 (D3), then run the adapter parity, shell and store suites. **This is the riskiest change**: it alters event timing for every subscriber, the store included.
5. Fix B6 (D5) and apply D4.
6. Fix B7 with a re-entrancy check in `evaluateGuardSync`, and close the backlog entry.
7. Planted defects, with results recorded here.
8. Docs: put the rules table in `docs/reference/core-api.md`, and update chapter 5.
9. A changeset, `npm run prepublish:check`, and the pull request.

**Done when** C1–C6 hold over generated interleavings, B1–B7 are fixed with a test that failed first, and every planted defect is caught.

## Out of scope

- Confirming a cancel (N10 in `narrowing.md`).
- Aborting hooks. An abandoned hook already running is ignored, not stopped; passing hooks an `AbortSignal` would be an addition, possible after 1.0.
- Two engines or two users on the same record (`multi-user-sync-spec.md`).
