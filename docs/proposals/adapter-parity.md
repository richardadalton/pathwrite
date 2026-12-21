# Adapter parity properties

Implementation plan for workstream 2 in `STRATEGY.md`. Status: **approved 2026-12-21** (D1–D6 as recommended).

---

## The gap

Six adapters wrap one engine, and each keeps its own copy of the snapshot in its framework's reactive primitive:

| Adapter | Holds the snapshot in | Updated from |
|---|---|---|
| React, React Native | a ref read by `useSyncExternalStore` | engine events, then a re-render |
| Vue | `shallowRef` | engine events |
| Solid | `createSignal` | engine events |
| Svelte | `$state.raw` | engine events |
| Angular | `BehaviorSubject` plus `signal` | engine events |

Each copy is correct only if the adapter handles every event that changes the snapshot, and re-seeds correctly whenever the engine changes under it. There are 449 adapter tests, all hand-written examples. None of them generates an event sequence, so a missed event or a stale re-seed survives as long as no example happens to hit it. The adapter defects fixed in 2026 were all this kind: an engine prop read once at mount (`fe25e97f`), a step component re-created on every event in Solid (`2b27f9e0`), and a remounted inner shell replaying hooks (`42cbd0aa`).

Workstream 1 made the comparison well-defined. A snapshot pulled from the engine now always equals the last one it pushed, so "what the adapter shows" can be compared with `engine.snapshot()` at any moment, with no ambiguity about which of the engine's two answers is right.

### A defect the property should find first

All six adapters update their copy only on `stateChanged`, `resumed`, `completed` and `cancelled`. `suspend()` emits only `suspended`, but it changes the snapshot: `status` goes from `"error"` to `"idle"` and `error` is cleared. Checked against React: after `suspend()`, `usePath().snapshot` still shows `status: "error"` with the error, while `engine.snapshot()` shows `"idle"` with no error. A shell would keep showing the error panel after the user chose "come back later".

This is the parity property's first proof of being red. It is fixed in this workstream, but only after the property has failed on it (see D6).

---

## The properties

**P1: parity.** For any generated path and any sequence of actions, at every observation point (D1), the snapshot an adapter exposes deep-equals `engine.snapshot()`.

**P2: shell safety.** For any generated path and action sequence, a mounted `PathShell` driven through it:

- never throws, and logs no unexpected console error (via `captureExpectedConsole`);
- renders the step content keyed `pathId:(formId ?? stepId)` for the current snapshot, or the completion or error panel when `status` is `"completed"` or `"error"`;
- has Next disabled exactly when `pending !== null`;
- keeps the same step DOM node across events that do not change the step (see D3).

The last point is the Solid remount defect (`2b27f9e0`), stated as a property rather than an example.

---

## The harness

### One generator, moved out of core

The workstream 1 generator in `packages/core/test/committed-snapshot.properties.test.ts` builds the right paths: async and sync guards, hooks that fail once or always, async `shouldSkip`, sub-paths, `StepChoice`, and an observation call at every await boundary. It moves to `test-utils/scenarios.ts`, where it is already reachable through the `#test-utils` alias. The core file imports it, unchanged in behaviour. Its action set grows to cover what changes a snapshot without navigating, and what changes the engine itself:

- `suspend`, `cancel` (top-level, so the snapshot becomes `null`), `restart`, `validate`, `resetStep`;
- `completionBehaviour` chosen per scenario (`stayOnFinal`, `reset`, `dismiss`);
- `swapEngine`: replace the adapter's engine with a fresh one started on the same path (the late-engine and re-seed class, D4).

The core invariants run over the larger action set too, which is free coverage for I1–I3.

### One driver per adapter

Each adapter supplies a small driver, and the property is written once against this interface:

```ts
interface AdapterDriver {
  /** Mount the adapter's hook (P1) or shell (P2) on `engine`. */
  mount(engine: PathEngine): Promise<void>;
  /** What the adapter exposes right now, without flushing. */
  read(): PathSnapshot | null;
  /** Let the framework apply pending updates: act() for React, flushSync() for Svelte, a no-op for Vue's shallowRef reads, and so on. */
  flush(): Promise<void>;
  /** Point the adapter at a different engine, in its own idiom: a new prop, a ref, an accessor, or adoptEngine(). */
  swapEngine(engine: PathEngine): Promise<void>;
  unmount(): void;
}
```

Each adapter's property file imports the shared generator and the shared check, and its own driver. The drivers reuse what each package's tests already use: `@testing-library/react` with `renderHook` (React and React Native), Vue's `effectScope` and `@vue/test-utils`, Solid's `createRoot`, Svelte's own `mount` and `flushSync`, and Angular's `PathFacade` directly for P1 and `TestBed` for P2.

---

## Decisions needed

**D1. When the comparison is made.** Frameworks apply updates at different times. Vue's `shallowRef`, Solid's signal, Svelte's `$state.raw` and Angular's signal can be read synchronously after a write, while React applies an update only when it re-renders.
*Recommendation:* two levels, one per kind.

- **Synchronous adapters (Vue, Solid, Svelte, Angular):** compare after every engine event, from a subscriber registered after the adapter's, and at every await boundary inside hooks, with no flush. This is the guarantee those adapters can actually give, so the property should hold them to it.
- **React and React Native:** compare after each action, once `act()` has flushed, and after `flush()` at each await boundary that the action's own `act()` allows. Mid-render reads are React's business, not the adapter's.

The weaker React check is stated in the file header, so no one mistakes it for the stronger one.

**D2. What "equals" covers.** The adapter's snapshot may legitimately be a different object, such as a proxy in Solid's shell or a frozen copy.
*Recommendation:* structural deep equality over the whole snapshot (`isDeepStrictEqual`, as I1 uses), not identity. No fields are excluded. If an adapter needs an exclusion, that is a finding to discuss, not a default.

**D3. How much of P2 to assert.** "Never throws" alone would not have caught any of 2026's shell defects.
*Recommendation:* all four points in P2. Rendering the right step content catches step-key and `StepChoice` lookup defects. Next disabled while pending checks the workstream 1 busy rule over generated sequences. Step node identity is the Solid remount class. Each point is cheap once the shell is mounted.

**D4. Engine swaps in P1.** A swap re-seeds, unsubscribes and re-subscribes, which is where `fe25e97f` lived. But it is a different action in each framework.
*Recommendation:* include `swapEngine` in the generated actions, implemented per driver. After a swap, P1 compares against the *new* engine, and an event emitted by the old engine must not change what the adapter shows. That second check is how a leaked subscription would show up.

**D5. Run counts.** Six adapters times two properties, with DOM mounting for P2, could slow a suite that runs in seconds today.
*Recommendation:* 100 runs per adapter for P1 and 30 for P2 by default, and a `PATHWRITE_PROPERTY_RUNS` environment variable to raise them locally. Each property also records `reached` counters, as the workstream 1 harness does (sub-paths, failures, choices, swaps, suspends). The suite fails if a counter is zero, so a generator that never reaches a state cannot pass silently.

**D6. How the `suspended` defect is fixed.** There are two options: the adapters handle `suspended`, or they stop keeping a list of events.
*Recommendation:* every adapter sets its snapshot from `engine.snapshot()` on every event, whatever its type. Since workstream 1, a pull always equals the last push, so this is always correct, and it removes the event list that went stale. It also closes the same gap for any event added later. The cost is one `snapshot()` call per event, which the adapters already make for `completed` and `cancelled`.

---

## Proving the properties fail

Per `STRATEGY.md`, each adapter's properties must be shown to catch a stale read before the workstream counts as done:

1. **Natural red:** P1 fails on the `suspended` defect in every adapter, before D6's fix. Record the failing scenario fast-check shrinks to.
2. **Planted reds after the fix,** in each adapter in turn, each reverted afterwards:
   - ignore `resumed` events, which fails on sub-path completion;
   - seed from the first engine only, ignoring a swap, which fails on `swapEngine`;
   - keep the old engine's subscription after a swap, which fails on an old-engine event.
3. **For P2, planted in each shell:**
   - look up step content by bare `stepId`, which fails on a sub-path step that shares an id with its parent's, or on a `StepChoice`;
   - disable Next on `status !== "idle"`, which fails on the busy rule;
   - Solid only: put back the tracked render from before `2b27f9e0`, which fails on node identity.

---

### Results for P1 (recorded 2026-12-21)

**Natural red.** The `suspended` defect was fixed in the engine (`bc41fd99`) before P1 existed: the extended generator found it first through workstream 1's I1. So P1 never failed on it naturally. The equivalent was run instead: with the engine's `stateChanged` for `suspend()` removed again, P1 fails in all six adapters on the code from before D6, and passes in all six after D6 (`c7bc5322`).

**Planted reds.** Each defect below was planted in each adapter on its own, P1 was run at its default 500 runs, and the file was restored afterwards. All 18 were caught in each of three rounds (54 of 54).

| Planted defect | How it was planted | Typical shrunk counterexample |
|---|---|---|
| Ignore `resumed` | keep the current snapshot when a `resumed` event arrives | `startSubPath`, `next` (the sub-path finishes) |
| Seed from the first engine only | drop the re-seed on swap (React: seed only while unseeded; Angular: re-read only while the facade's snapshot is null) | `next`, `swapEngine` |
| Keep the old engine's subscription | drop the unsubscribe on swap (React: the subscription's cleanup does nothing) | `swapEngine`, then any action that emits |

The 500-run default comes from this step: at 100 runs, "ignore `resumed`" in Vue was caught in only 7 of 10 runs.

### Results for P2 (recorded 2026-12-21)

**Findings.** None. P2 passed in all six shells at its default 30 runs, and in a search of 300 runs per shell (1,800 scenarios). Every shell already rendered the right content, showed the right panel and kept Next disabled exactly while pending, including mid-navigation.

**Planted reds.** Each defect below was planted in each shell on its own and P2 was run at 30 runs. All 19 were caught in each of three rounds (57 of 57).

| Planted defect | Shells | What catches it |
|---|---|---|
| Step key ignores `formId` | all six | a `StepChoice` step shows no content |
| Step key is the bare step id, without `pathId` | all six | no step shows content |
| Next disabled on `status !== "idle"` instead of `pending !== null` | all six | Next is enabled mid-navigation |
| Step render tracked on the snapshot (the code before `2b27f9e0`) | Solid | the step's DOM node is replaced on an event that leaves the step unchanged |

The first round missed the Next defect in React Native, because the check accepted either the button's `disabled` or its `aria-disabled`, and only `disabled` had been planted. The check now requires both to match `pending`: a button announced as disabled that still takes presses is a defect too.

The proposal's "sub-path step that shares an id with its parent's" cannot occur in generated paths, whose root and sub-path ids never overlap (`r…`, `s…`). The bare-id plant covers the same lookup.

**How the harness differs from the plan.**

- **Mid-navigation checks.** The generated hooks take an optional `pause`, awaited after their first await. P2's pause lets the framework render and checks the DOM while the navigation is still pending; core and P1 do not pass one, so their timing is unchanged. Pauses from async guards that `snapshot()` starts and never awaits are ignored outside the harness's own actions.
- **React without `act()`.** `act()` holds renders until its scope ends, which hides the DOM mid-navigation, and flushing inside it overlaps `act()` calls. The React and React Native drivers turn the act environment off and wait for React's scheduler, as an app does.
- **Reaching completion.** Random sequences rarely finish a path. After the generated actions, the harness makes up to 12 more `next` calls (`retry` from an error), and every property run also includes one fixed scenario that completes (`COMPLETING_SCENARIO`), so the completion panel is checked on every run. Every reached counter must be non-zero.
- **Timeout.** P2 tests get a timeout scaled to their run count (`shellTimeout()`), since vitest's 5 seconds is too short at 300 runs.

## Order of work

On a branch, as one pull request: the natural red would fail CI on `main`.

1. **Move the generator** to `test-utils/scenarios.ts`, and extend its actions as described above. The core invariants keep passing over the larger action set. If they do not, that is a core finding, handled before anything else.
2. **Write the shared P1 check and the six P1 drivers.** Run them and record the `suspended` failure in each adapter.
3. **Fix D6** in all six adapters. P1 goes green.
4. **Run the planted reds for P1**, adapter by adapter.
5. **Write the shared P2 check and the six P2 drivers,** run them, and fix what they find. Each fix gets its own commit and its own planted red.
6. **Run the planted reds for P2.**
7. **Changeset:** a patch for the six adapters, for the `suspended` fix and anything else P1 and P2 find.
8. **Gate:** `npm run prepublish:check`, then the pull request.

## Risks

- **React's flush model.** Inside an action already wrapped in `act()`, a nested `act()` at a hook's await boundary may be refused or may warn. If it can't be done cleanly, the React check stays at action boundaries only (D1), and the file says so.
- **React Native runs against the stub.** Its P1 is real React, since `usePath` is a plain hook. Its P2 renders through the hand-written `react-native` stub, so P2 there proves shell logic, not platform behaviour. Workstream 3 replaces the stub run.
- **Angular `TestBed` cost.** Mounting the shell per run is the slowest driver. If 30 runs is too slow, P2 for Angular runs fewer, and the reduced count is written into the file.
- **Findings may be numerous.** P2 runs over shell code that has never seen generated input. Each finding is fixed with its own commit and its own planted red, never by narrowing the generator. If a finding turns out to be a design question (for example, what a shell should show while a sub-path starts), it goes back to you before it is fixed.

## Out of scope

- **Workstream 5's concurrency property:** actions issued without awaiting. P1 awaits each action. The driver interface is built so workstream 5 can reuse it.
- **Store persistence across the generated space:** workstream 4.
- **Performance of the adapters themselves**, such as re-render counts. P1 checks values, not how many updates it took to reach them.
