# Committed snapshot and pending navigation

Implementation plan for workstream 1 in `STRATEGY.md`. Status: **approved 2026-12-19** (D1–D4 as recommended).

---

## The defect

The engine has two meanings of "current", and they disagree during a navigation. `next()` into a step whose `onEnter` is async:

```
pushed (events):     a/validating -> a/leaving -> b/idle
pulled mid-flight:   engine.snapshot() → b/entering, data not yet patched by onEnter
```

The cause is that every navigation mutates the live `ActivePath` as it goes (`currentStepIndex += 1`, `applyPatch`, `skipSteps`, `cacheResolvedChoiceStep`, `stepEntryData`) and only *emits* at chosen points. Anything that builds a snapshot in between — a pull, a `setData` emit, an adapter re-seeding — sees a step that was never committed.

Failure has the same root. An `onEnter` failure leaves the user on the new step with the old step's `onLeave` patch applied, because both were written to live state before the failure.

---

## The model

**Committed state** is what `snapshot()`, every event, `exportState()` and every observer see. It changes only at a commit.

**A navigation in flight** works on a draft and is described by `snapshot.pending`. It commits all at once or not at all.

```ts
type PathStatus = "idle" | "completed" | "error";

type PendingAction = "start" | "startSubPath" | "next" | "previous" | "goToStep" | "goToStepChecked" | "cancel";
type PendingPhase = "validating" | "leaving" | "entering" | "completing";

interface PathSnapshot<TData> {
  // ...as today, all describing committed state...
  status: PathStatus;
  pending: { action: PendingAction; phase: PendingPhase } | null;
  error: { message: string; action: PendingAction; phase: PendingPhase; retryCount: number } | null;
}

class PathEngine<TData> {
  settled(): Promise<PathSnapshot<TData> | null>; // resolves when pending is null
}
```

- `"entering" | "validating" | "leaving" | "completing"` leave `PathStatus`. `ErrorPhase` becomes `PendingPhase`.
- `error` gains `action`, so a shell knows what failed (needed now that retry re-issues the action).
- Phase changes still emit `stateChanged`, so a shell can show "Checking…" during `validating`. Each emit carries the committed snapshot plus the current `pending`.

### The draft

Hooks receive a copy of the data and return patches (`makeCtx` copies `active.data`; no hook can touch engine state), so a draft is straightforward:

- **Position:** the target path, step index, `resolvedSkips`, `visitedStepIds`, the resolved `StepChoice` cache, `stepEntryData`, `stepEnteredAt`, and any stack push or pop. All are cloned from the committed path when the navigation begins.
- **Data:** a list of patches (`onLeave`, `onEnter`, `onSubPathComplete`, `onSubPathCancel`). It is not a data copy. Hooks and `shouldSkip` see committed data with the patches so far applied.
- **Commit:** apply the position, then apply the patches onto the committed data *as it is at commit time*, clear `pending`, and emit once (`stateChanged`, `resumed` or `completed` as today).
- **Revert:** drop the draft, set `error`, clear `pending`, emit. Committed state is untouched.

The generation counter stays. `start()` / `restart()` mid-flight bump it, and a stale navigation drops its draft.

### Retry

The per-phase retry closures go: `_pendingRetry`, `_enterCurrentStepWithErrorHandling`, `_finishActivePathWithErrorHandling` and the split-out `_runSubPathCancelHook` retry. A failure records `{ action, args }`, for example `goToStep` with its target and options. `retry()` re-issues that action from the start with cause `"retry"`, and `retryCount` behaves as today.

Under revert this follows from the rule, case by case:

| Failure | Today | Proposed |
|---|---|---|
| `onEnter` of the next step | on the new step, leave patch applied, retry re-runs `onEnter` | on the old step, nothing applied, retry re-runs guard + `onLeave` + `onEnter` |
| `onSubPathComplete` | on the sub-path's last step, retry re-runs the hook | same place, retry re-runs the sub-path's last guard + `onLeave` + the hook |
| top-level `onComplete` | on the final step, retry re-runs `onComplete` | same place, retry re-runs guard + `onLeave` + `onComplete` |
| `onSubPathCancel` | parent already active, retry re-runs the hook | still in the sub-path, retry re-issues the cancel |
| first `onEnter` of a sub-path | sub-path active with the error | parent step with the error, sub-path never pushed |

---

## Decisions needed

**D1. `setData` while a navigation is pending.** Shells disable the buttons but not the inputs, so a user can type during "Checking…".
*Recommendation:* allow it. It writes committed data and emits (the snapshot shows the old step, the new data and `pending`). The navigation's patches apply on top at commit, so **a hook's patch wins for any key it sets**. Hooks see data as of when they started, which is already true because `makeCtx` copies. `resetStep()` is the same. `validate()` and `suspend()` stay settled-only, as today.

**D2. Root `start()` and `restart()`.** There is no earlier committed state to keep on screen, and a `null` snapshot would make an `autoStart={false}` shell show its Start button again during the first `onEnter`.
*Recommendation:* the root start commits the path at its first step immediately, with `pending: { action: "start", phase: "entering" }`. Pushed and pulled snapshots still agree, and that's the invariant. A failure leaves that step with the error, and retry re-runs `onEnter`. `startSubPath()` behaves like `next()`: the parent stays on screen until the sub-path commits.

**D3. The visible UX change.** Today, during an async `onEnter`, a shell renders the *new* step, and the docs suggest "`status === "entering"` — show a skeleton inside the step area". Under this model the *old* step stays until the new one is ready, with `pending` set, which is how Solid 2 and React transitions behave.
*Recommendation:* accept it, and rewrite the async guidance (chapter 5 and the core API reference) around `pending.phase`. A step that wants a skeleton for slow data can still load it itself after mounting.

**D4. Top-level `cancel()`** stays outside the model. It removes the path, emits `cancelled` and then awaits `onCancel`, so there is nothing to commit or revert.

---

## Invariants first

A new file, `packages/core/test/committed-snapshot.properties.test.ts`, uses fast-check over generated paths. They have async and sync guards, hooks and `shouldSkip`, sub-paths and `StepChoice`, and failures injected into any phase.

- **I1 — pulled equals pushed.** At every emit, and at every await boundary in between, `engine.snapshot()` equals the last emitted snapshot.
- **I2 — failure commits nothing.** A navigation whose guard or hook throws leaves committed state exactly as it was, apart from `error`. "Committed state" here means `exportState()` plus the snapshot with `error` and `pending` excluded.
- **I3 — settled statuses only.** `snapshot.status` is never anything but `idle`, `completed` or `error`. After the change the type guarantees this; the property keeps it true at runtime.

**Proven red before any engine change:** I1 fails today (the `b/entering` read above), and I2 fails today (an `onEnter` failure leaves the new step). Both are run and recorded red first. After the change, a mutation proof: reintroduce one live write before commit (say, `currentStepIndex += 1` on the committed path) and confirm I1 goes red.

---

## Order of work

All of this happens on a branch, because the red invariants would fail CI on `main`. It lands as one pull request.

1. **Invariants (red):** I1–I3 as above, with their red runs recorded.
2. **Core types:** `PathStatus`, `PendingAction`, `PendingPhase`, `snapshot.pending`, `error.action`, `settled()`.
3. **Core engine:**
   - the draft and the commit/revert helpers;
   - rewrite `_startAsync` (sub-path), `_nextAsync`, `_previousAsync`, `_goToStepAsync`, `_goToStepCheckedAsync`, the sub-path cancel path and `finishActivePath` (including `completionBehaviour` `reset` and `dismiss`) onto them;
   - the busy guard becomes `this._pending !== null`;
   - retry by re-issuing the action.
   `exportState()` reads committed state only. `fromState()` keeps mapping any non-settled `_status` to `idle`, so states saved by older versions still restore. No `SerializedPathState` version bump is needed.
4. **`matchesStrategy`:** "settled" becomes `pending === null`.
5. **Store:** check the persistence paths against the new settled rule, and update `store/test/index.test.ts`.
6. **Six shells:** about 35 `status !== "idle"` checks become busy (`pending !== null`) or busy-or-error as each site needs. Loading labels key off `pending`. No other shell logic changes.
7. **Existing tests:** `core/test/path-engine.test.ts` has 36 assertions on transient statuses and `serialization.properties.test.ts` has 5. They are rewritten to assert `pending` sequences, not deleted. Retry tests are rewritten to the revert semantics in the table above.
8. **Docs and demos:**
   - `docs/reference/core-api.md` (15 references), chapters 3–6 and 12, and the core README;
   - the six `EligibilityStep` demos and `shared-workflows/demo-workflow-job-application`, which read transient statuses;
   - a "hooks may re-run on retry; make side effects idempotent" note in the hooks docs.
9. **Changeset:** a breaking minor for core, the store and all six adapters.
10. **Gate:** `npm run prepublish:check`, `smoke:demos`, then the pull request.

## Risks

- **This is engine work, the kind that produced the September regressions.** I1–I3 are the defence, plus the existing 1,049 tests rewritten rather than removed.
- **Hooks can re-run on retry** (decided, see `STRATEGY.md`). Side-effecting hooks must be idempotent.
- **`StepChoice` resolution** currently mutates the live path (`cacheResolvedChoiceStep`); it must move into the draft, or I1 breaks on choice steps.
- **`completionBehaviour: "reset"`** calls `restart()` from inside completion, so it must be restructured to commit first and then restart.

## Out of scope

The workstream 2 parity property and the workstream 5 concurrency property. Both get simpler afterwards and reuse this test harness, but they are their own workstreams.
