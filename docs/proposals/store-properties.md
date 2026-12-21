# Store properties over the real space

Implementation plan for workstream 4 in `STRATEGY.md`. Status: **approved 2026-12-21** (D1–D7 as recommended).

---

## The gap

`persistence()` and `restoreOrStart()` carry two kinds of test today:

- **`packages/store/test/persistence.invariants.test.ts`**, five tests that state real guarantees (saved work survives a transient fault, a completed path leaves nothing behind, a finished path is never resumed) but drive each one with one fixed scenario: the same three-step path, one hand-written store, one strategy. Its own header says so: "Generating over the real space — strategy × debounce × event sequence × store latency — is the stronger version and is not done here."
- **`packages/store/test/index.test.ts`**, 68 examples, several written after a specific ordering bug ("no change is lost behind a slow save", "a completion delete never outlives the next session", "flush() and dispose()").

The two worst store defects this year, a dropped in-flight save and a completion delete racing the next session's save, were both ordering bugs, and each was found by a user-shaped scenario nobody had written down. The observer has five strategies, an optional debounce, a serial queue with a collapse flag, a completion latch, a tombstone fallback, and `flush()` and `dispose()`, all running against a store of arbitrary latency. That space is where its defects live, and none of it is generated.

---

## What was checked before writing this

Two short probes, each a throwaway test against `src`, deleted afterwards. Both found a defect.

**Finding 1: under `onComplete`, a `flush()` in flight at completion resumes a finished path.** `onComplete` writes its audit record with a direct `store.save()`, outside the queue that orders every other operation, and never sets the `finished` latch. With a 100 ms save:

1. Start a two-step path with an `onComplete` hook, press Next.
2. `flush()` (a `visibilitychange` handler, an unmount) starts a save of step 2 with status `idle`.
3. Next completes the path; the audit record (`completed`) is written at once and lands first.
4. The slow flush save lands second and overwrites it.

At rest the store holds step 2, `idle`. `restoreOrStart` resumes it, Next runs `onComplete` again: `{"step":1,"status":"idle","restored":true,"completions":2}`. That is the double submit the tombstone work in 0.15.0 was written to prevent, through a path it did not cover. Two store operations were in flight at once, and they landed out of order.

**Finding 2: after a failed save, `flush()` does not retry.** `changedSinceSave` is cleared when a save *starts*, not when it succeeds. With `onNext` or `onEveryChange`: save at step 1, a 503 on the save of step 2, then `flush()`: no request is made and the store stays on step 1 while the engine is on step 2 (`{"engineStep":2,"storedStep":1,"flushRetried":false}`). `flush()`'s documentation says it writes "if anything changed since the last save"; a failed save is not a save. The user loses one step on reload, silently, after the app did exactly what the docs say to do on `beforeunload`.

**Observation, not a defect yet.** With `onEveryChange`, a save requested before completion and still waiting in the queue runs after `completed` and exports the completed state, then the delete runs. Nothing resumable is left at rest, but it is a write after completion, so the invariant needs a precise wording (D3).

**Tooling.** `fast-check` 4.6 is already a root dev dependency, used by the core property suites and by `test-utils/parity.ts`, whose `PATHWRITE_PROPERTY_RUNS` override this suite can share.

---

## The plan

One generated property suite over the observer and `restoreOrStart`, replacing the fixed scenarios in `persistence.invariants.test.ts` (renamed `persistence.properties.test.ts`, with today's five scenarios kept as fast-check `examples` so they always run).

**What is generated:**

- **Configuration:** strategy (all five), `debounceMs` (0, below the typical step gap, above it), `completionBehaviour` (`stayOnFinal`, `reset`, `dismiss`), and path shape (flat, with a sub-path, with an async guard), reusing the core generators where they fit.
- **A command sequence:** `next`, `previous`, `goToStep`, `setData`, start and cancel a sub-path, `suspend`, `flush()`, `dispose()`, and "advance time by *t*", issued without waiting for each other, the way handlers fire.
- **The store:** a probe store whose every `save`, `load` and `delete` takes a generated delay and may fail with a generated error (transient or unusable). Time is fake (`vi.useFakeTimers`), so the debounce and the store delays share one clock and a run is deterministic and replayable from its seed.
- **A second session:** after the sequence, optionally `restoreOrStart` from the same store and press Next, so "resumed into a second submit" is checked end to end, not inferred.

**What is asserted** (store operations are recorded with start and end times, and each save carries the engine export sequence it was taken from):

- **P1. One operation at a time.** For a key, no two store operations (saves, deletes, the tombstone) overlap. Finding 1 fails this.
- **P2. In order.** Saves land in the order they were requested, and each exports state no older than the one before it. A later write never carries earlier state.
- **P3. Settled state is stored at rest.** After a final `flush()` and the clock run out, with no failure on the last write: the stored record equals `engine.exportState()` for an active path. Without the final `flush()`, it equals the export at the last event the strategy saves on, computed by a model of `matchesStrategy`. Finding 2 fails the first half.
- **P4. A finished path stays finished.** After `completed`, nothing is written that `restoreOrStart` would resume (D3), the record at rest is either gone or marked `completed`, and the second session never runs `onComplete` again. Finding 1 fails this too.
- **P5. A transient fault destroys nothing.** Today's strongest invariant, now over generated faults and stores rather than four fixed errors: a `load` that fails without reading the record never deletes it.

---

## Decisions needed

**D1. How store latency is modelled.**
*Recommendation:* fake timers with generated per-operation delays, as above. `fc.scheduler()` orders promises but cannot see `setTimeout`, and the debounce is a timer, so it would cover half the space. Fake timers cover both on one clock, at the cost of a little care: every command awaits `vi.advanceTimersByTimeAsync(0)` so microtasks settle before the next.

**D2. Which stores the property runs against.**
*Recommendation:* the probe store for the full space (500 runs by default, through `PATHWRITE_PROPERTY_RUNS`), and P1–P4 again at 50 runs each against the three real stores: `LocalStorageStore` over an in-memory adapter, `AsyncStorageStore` over an adapter with generated delays, and `HttpStore` over a fake `fetch` with generated delays and status codes. That checks the built-in stores keep the contract the probe stands in for, which is what workstream 3 was about for React Native.

**D3. What "nothing written after completion" means.**
*Recommendation:* "no write after `completed` leaves a resumable record", plus a stricter rule in the code: a queued save re-checks `finished` when it *runs*, not only when it is requested, and skips if the path has finished. That removes the write in the observation above and makes the invariant simple to state. The tombstone stays a permitted write.

**D4. Fixing finding 1.**
*Recommendation:* route the `onComplete` audit save through the queue and set the `finished` latch, as the other strategies do. Then a flush in flight finishes first and the audit record lands last, and a `flush()` after completion writes nothing. `flush()` under `onComplete` keeps writing mid-path state before completion, which is its documented behaviour and what lets an `onComplete` app save on unload. A store patch changeset and an example test that fails without the fix.

**D5. Fixing finding 2.**
*Recommendation:* when a save fails, set `changedSinceSave` back to `true`, so the next `flush()` (or the next strategy event) writes again. No automatic retry or backoff: that is new behaviour and belongs to the app via `onSaveError`. A store patch changeset and an example test.

**D6. Run count and time budget.**
*Recommendation:* 500 runs for the probe property, 50 per real store, inside the normal `vitest run`. If the suite adds more than about 10 seconds locally, drop the probe default to 200 and leave 500 for `PATHWRITE_PROPERTY_RUNS=500` in `prepublish:check`.

**D7. What happens to the existing examples.**
*Recommendation:* keep every example in `index.test.ts`. They document behaviour in readable form and run in milliseconds. Each one that P1–P5 now subsume gets a one-line comment naming the property, so nobody deletes the property thinking the example covers it, or the reverse.

---

## Proving the suite fails

As in workstreams 1–3, each property is shown to catch a planted defect, reverted afterwards, before the real fixes land:

| Planted defect | Must fail |
|---|---|
| `enqueue` runs `op()` at once (no queue) | P1, P2 |
| export taken when the save is requested, not when it runs | P2, P3 |
| `saveQueued` collapse drops the follow-up save | P3 |
| `flush()` ignores a pending debounce timer | P3 |
| completion does not disarm the debounce timer | P4 |
| the `finished` latch is never set | P4 |
| no tombstone when the completion delete fails | P4 |
| `restoreOrStart` deletes on any load error (the 0.14 behaviour) | P5 |
| `start` does not clear `finished` (so `reset` never saves again) | P3 |

And the two findings, unfixed, must fail P1/P4 and P3 respectively, with a shrunk counterexample short enough to read. A property that never generates the state it is about is the failure mode principle 3 warns of, so each run records coverage counters (completions reached, sub-paths entered, saves failed, saves overlapping a completion) and the suite fails if any is zero across the runs.

---

### Results (recorded 2026-12-21)

**The suite.** `packages/store/test/persistence.properties.test.ts`, over a harness in `persistence-harness.ts`. Each run generates the configuration, up to 25 commands (each either awaited or not), per-operation store delays and faults on one fake clock, and a second session that restores from the same store (plain, after a transient load fault, or after an unusable one). P3 is checked when each `flush()` resolves, not only at rest: checked only after the clock ran out, a `flush()` that resolved before its write landed was covered by the debounce timer firing later. 2000 runs over the probe store take about a second; 200 runs each over `LocalStorageStore`, `AsyncStorageStore` and `HttpStore` (D2), whose second-session load faults come from their own backends: a `getItem` that throws, a 503 from `fetch`, a stored value that is not JSON.

**Run count (D6).** 2000, not 500: two planted defects (rows 6 and 12 below) were caught in 3 of 5 runs at 500 and 5 of 5 at 2000.

**Fixed.** Each fix has its own commit, example test (shown failing first) and store patch changeset:

1. **Finding 1** (D4): the `onComplete` audit record goes through the queue and sets the `finished` latch.
2. **Finding 2** (D5): a failed save marks its state unsaved again, so the next `flush()` writes it.
3. **Finding 3, found by P3:** with `completionBehaviour: "reset"`, a save waiting in the queue at completion sat ahead of the completion delete, and the new session's save request was merged into it. It wrote the new session, the delete wiped it, and `flush()` then had nothing to write. This is the bug class 0.15.0 fixed, by another route. Completion now starts a new session for the queue: a save requested before it is skipped, and later requests queue behind the delete. That also settles D3: the queued-save write after completion no longer happens.

**Order of work changed:** the fixes came before the planted reds, not after them, because a planted defect can only be shown caught against a property that otherwise passes.

**What the properties allow, and why.** None of these is a defect in the observer, but each needed saying:

- After `dispose()`, which stops persistence by contract, the observer never sees a completion, so P4 does not apply.
- If the completion delete fails *and* the tombstone after it fails, the final step's record stays, and there is nothing further to try.
- If a save already in flight when `flush()` is called fails, `flush()` resolves without retrying it. The failure is reported through `onSaveError`, and the next `flush()` writes it.

**Open, for a decision:**

- **A failed `onComplete` audit save leaves an earlier `flush()` record.** If an app called `flush()` mid-path under `onComplete` and the audit write then fails, the mid-path record stays and is resumable. Deleting the record when the audit write fails would close it, at the cost of the audit record. The properties treat it like the double failure above.
- **A top-level `cancel()` leaves the saved record.** The observer does nothing on `cancelled`, so the next session resumes the path the user cancelled. Nothing in the docs says whether that is intended.

**Planted reds**, in `packages/store/src/index.ts`, each run 5 times at the default 2000 runs, reverted afterwards:

| # | Planted defect | Caught | First violation |
|---|---|---|---|
| 1 | no queue: every operation runs at once | 5/5 | P1 |
| 2 | export taken when the save is requested | 5/5 | P3 |
| 3 | collapse flag cleared after the save lands, not before it exports | 5/5 | P3 |
| 4 | `flush()` neither cancels nor replaces a pending debounce | 5/5 | P3 (at `flush()`) |
| 5 | completion does not disarm the debounce timer | 0/5 | none: equivalent, the latch and the session check already stop that save |
| 6 | the `finished` latch is never set | 5/5 | P4 |
| 7 | no tombstone after a failed completion delete | 5/5 | P4 |
| 8 | `restoreOrStart` deletes on any load error (before 0.15.0) | 5/5 | P5 |
| 9 | a new start does not clear the `finished` latch | 5/5 | P3 |
| 10 | finding 1 unfixed | 5/5 | P1, P4 |
| 11 | finding 2 unfixed | 5/5 | P3 |
| 12 | finding 3 unfixed | 5/5 | P4 |

Against the built-in stores: `LocalStorageStore` and `AsyncStorageStore` reporting a backend fault as `UnusableStateError`, and `HttpStore` doing so for a 503, each fail P5.

**Reached**, in one default run: 333 completions, 82 sub-path returns, 206 failed saves, 64 completions with a save in flight, 566 runs whose debounce fired a save, 1603 second sessions, 327 transient load faults over a stored record. The suite fails if any of these is zero; with the completion counter disabled, it does.

**Kept as examples (D7).** The five fixed scenarios stay as plain tests rather than fast-check `examples`: they use their own store and states a generated run cannot express, such as a record seeded with version 999. The example groups in `index.test.ts` that the properties now cover each say which ones.

---

## Order of work

1. **The probe store and the generator**, with the coverage counters, and P1–P5 against the probe store. Confirm findings 1 and 2 fail with readable shrinks.
2. **Plant the reds** in the table, and record the results here.
3. **Fix finding 1** (D4) and **finding 2** (D5), each its own commit with an example test and a changeset. Apply D3.
4. **The real stores** (D2).
5. **Rename and fold in** the fixed scenarios as examples, comment the subsumed examples (D7).
6. **Docs:** the store README's `flush()` and `onComplete` notes if behaviour changed, and `STRATEGY.md`.

On a branch, as one pull request. The two fixes ship as a 0.16.3 patch.

---

## Risks

- **Fake timers and promises.** A missed `advanceTimersByTimeAsync` leaves a store operation unsettled, and the property then asserts on a half-finished run. Guard: every run ends by draining the clock and the queue, and asserts that nothing is still in flight before checking P3 and P4.
- **The model in P3 can be wrong.** The "last event the strategy saves on" oracle is a second implementation of `matchesStrategy`. Use the exported `matchesStrategy` itself to classify recorded events, so the model is only the bookkeeping, not the strategy logic.
- **Runtime.** Each run is a few dozen commands over fake time, so it should be fast, but D6 sets the escape hatch.

---

## Out of scope

- **Multi-tab and multi-user writes to the same key** (`docs/proposals/multi-user-sync-spec.md`).
- **Real network, IndexedDB, or React Native's AsyncStorage** on a device.
- **Retry and backoff** for failed saves (D5).
- **Concurrent navigations** without a store: workstream 5.
