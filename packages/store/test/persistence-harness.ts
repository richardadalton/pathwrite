import fc from "fast-check";
import { vi } from "vitest";
import { PathEngine, matchesStrategy } from "@daltonr/pathwrite-core";
import type {
  ObserverStrategy,
  PathDefinition,
  PathEvent,
  PathStore,
  SerializedPathState,
} from "@daltonr/pathwrite-core";
import { persistence, restoreOrStart, UnusableStateError } from "../src/index";

/**
 * Generated runs of `persistence()` and `restoreOrStart()` over the space the
 * fixed scenarios never reached: strategy x debounce x completion behaviour x
 * command sequence x store latency and faults (workstream 4,
 * docs/proposals/store-properties.md).
 *
 * Time is fake. The debounce, async guards and every store delay share one
 * clock, so a run is deterministic and replays from its seed.
 */

// ---------------------------------------------------------------------------
// Generated input
// ---------------------------------------------------------------------------

export type Command =
  | { kind: "next" }
  | { kind: "previous" }
  | { kind: "goToStep"; pick: number }
  | { kind: "setData"; value: number }
  | { kind: "startSubPath" }
  | { kind: "cancel" }
  | { kind: "suspend" }
  | { kind: "restart" }
  | { kind: "start" }
  | { kind: "startOver" }
  | { kind: "flush" }
  | { kind: "dispose" }
  | { kind: "advance"; ms: number };

/** A command and whether the caller waits for it before issuing the next. */
export interface Step {
  command: Command;
  awaited: boolean;
}

export type SecondSession = "none" | "ok" | "transient" | "unusable";

export interface Run {
  strategy: ObserverStrategy;
  debounceMs: number;
  completionBehaviour: NonNullable<PathDefinition["completionBehaviour"]>;
  rootSteps: number;
  /** Index of the root step whose `canMoveNext` waits, or null. */
  asyncGuardAt: number | null;
  guardMs: number;
  /** Delay of each store operation in turn; cycled. */
  delays: number[];
  /** Store operations (by index) that fail. */
  failAt: number[];
  /** Every delete fails too: the completion delete, and so the tombstone path. */
  failDeletes: boolean;
  steps: Step[];
  secondSession: SecondSession;
  cancelBehaviour: "discard" | "keep";
}

const arbCommand: fc.Arbitrary<Command> = fc.oneof(
  { weight: 6, arbitrary: fc.constant({ kind: "next" as const }) },
  { weight: 2, arbitrary: fc.constant({ kind: "previous" as const }) },
  { weight: 1, arbitrary: fc.nat(5).map((pick) => ({ kind: "goToStep" as const, pick })) },
  { weight: 3, arbitrary: fc.nat(99).map((value) => ({ kind: "setData" as const, value })) },
  { weight: 1, arbitrary: fc.constant({ kind: "startSubPath" as const }) },
  { weight: 1, arbitrary: fc.constant({ kind: "cancel" as const }) },
  { weight: 1, arbitrary: fc.constant({ kind: "suspend" as const }) },
  { weight: 1, arbitrary: fc.constant({ kind: "restart" as const }) },
  // A new path, possibly after a cancel ("Start over"), which restart() cannot do.
  { weight: 1, arbitrary: fc.constant({ kind: "start" as const }) },
  // Cancel then start at once, unawaited: a "Start over" button.
  { weight: 1, arbitrary: fc.constant({ kind: "startOver" as const }) },
  { weight: 3, arbitrary: fc.constant({ kind: "flush" as const }) },
  { weight: 1, arbitrary: fc.constant({ kind: "dispose" as const }) },
  { weight: 3, arbitrary: fc.integer({ min: 1, max: 300 }).map((ms) => ({ kind: "advance" as const, ms })) }
);

export const arbRun: fc.Arbitrary<Run> = fc.record({
  strategy: fc.constantFrom<ObserverStrategy>(
    "onEveryChange",
    "onNext",
    "onSubPathComplete",
    "onComplete",
    "manual"
  ),
  debounceMs: fc.constantFrom(0, 0, 20, 150),
  completionBehaviour: fc.constantFrom<Run["completionBehaviour"]>("stayOnFinal", "reset", "dismiss"),
  rootSteps: fc.integer({ min: 2, max: 4 }),
  asyncGuardAt: fc.option(fc.nat(3), { nil: null }),
  guardMs: fc.integer({ min: 1, max: 80 }),
  delays: fc.array(fc.constantFrom(0, 0, 5, 40, 120), { minLength: 1, maxLength: 6 }),
  failAt: fc.uniqueArray(fc.nat(15), { maxLength: 3 }),
  failDeletes: fc.boolean(),
  steps: fc.array(fc.record({ command: arbCommand, awaited: fc.boolean() }), { minLength: 1, maxLength: 25 }),
  secondSession: fc.constantFrom<SecondSession>("none", "ok", "ok", "transient", "unusable"),
  cancelBehaviour: fc.constantFrom<Run["cancelBehaviour"]>("discard", "discard", "keep"),
});

// ---------------------------------------------------------------------------
// The store
// ---------------------------------------------------------------------------

export interface Op {
  kind: "save" | "load" | "delete";
  index: number;
  /** Engine event count when the operation started and when it ended. */
  startedAt: number;
  endedAt: number | null;
  ok: boolean | null;
  /**
   * The event count of the `completed` showing when it started (a completed
   * path not yet followed by a new start), or null.
   */
  finishedAt: number | null;
  /**
   * The event count of a top-level cancel under "discard" showing when it
   * started (not yet followed by a new start), or null.
   */
  discardedAt: number | null;
  state?: SerializedPathState;
}

/**
 * The store every property runs over: records every operation with the event
 * count at its start and end, takes a generated delay, and fails the
 * operations it is told to. Wraps an inner store, so the same record keeping
 * runs over the built-in stores too.
 */
export class LatencyStore implements PathStore {
  ops: Op[] = [];
  inFlight = 0;
  maxInFlight = 0;
  /** Set to false for the final phase, so a last write can always land. */
  faults = true;
  private next = 0;

  constructor(
    private readonly inner: PathStore,
    private readonly delays: number[],
    private readonly failAt: ReadonlySet<number>,
    private readonly failDeletes: boolean,
    private readonly clock: () => number,
    private readonly finished: () => number | null,
    private readonly discarded: () => number | null
  ) {}

  private async run<T>(kind: Op["kind"], state: SerializedPathState | undefined, op: () => Promise<T>) {
    const index = this.next++;
    const record: Op = {
      kind,
      index,
      startedAt: this.clock(),
      endedAt: null,
      ok: null,
      finishedAt: this.finished(),
      discardedAt: this.discarded(),
      state,
    };
    this.ops.push(record);
    this.inFlight++;
    this.maxInFlight = Math.max(this.maxInFlight, this.inFlight);
    try {
      const delay = this.delays[index % this.delays.length];
      if (delay) await new Promise((r) => setTimeout(r, delay));
      if (this.faults && (this.failAt.has(index) || (kind === "delete" && this.failDeletes)))
        throw new Error("HTTP 503: Service Unavailable");
      const result = await op();
      record.ok = true;
      return result;
    } catch (error) {
      record.ok = false;
      throw error;
    } finally {
      record.endedAt = this.clock();
      this.inFlight--;
    }
  }

  save(key: string, state: SerializedPathState): Promise<void> {
    return this.run("save", state, () => this.inner.save(key, state));
  }
  load(key: string): Promise<SerializedPathState | null> {
    return this.run("load", undefined, () => this.inner.load(key));
  }
  delete(key: string): Promise<void> {
    return this.run("delete", undefined, () => this.inner.delete(key));
  }
}

/** A plain in-memory store, the inner store of the probe. */
export class MemoryStore implements PathStore {
  records = new Map<string, SerializedPathState>();
  async save(key: string, state: SerializedPathState) {
    this.records.set(key, structuredClone(state));
  }
  async load(key: string) {
    const r = this.records.get(key);
    return r ? structuredClone(r) : null;
  }
  async delete(key: string) {
    this.records.delete(key);
  }
}

// ---------------------------------------------------------------------------
// Running one generated case
// ---------------------------------------------------------------------------

/** How often each state the properties are about was reached, across runs. */
export interface Reached {
  completions: number;
  subPaths: number;
  failedSaves: number;
  savesOverCompletion: number;
  debouncedSaves: number;
  secondSessions: number;
  transientLoads: number;
  discards: number;
  savesOverDiscard: number;
  startsAfterDiscard: number;
}

export const emptyReached = (): Reached => ({
  completions: 0,
  subPaths: 0,
  failedSaves: 0,
  savesOverCompletion: 0,
  debouncedSaves: 0,
  secondSessions: 0,
  transientLoads: 0,
  discards: 0,
  savesOverDiscard: 0,
  startsAfterDiscard: 0,
});

/** Reads the record as stored, outside the probe's bookkeeping. */
export type Peek = () => Promise<SerializedPathState | null>;

export interface Target {
  /** The store under test. The probe adds delays and faults around it. */
  inner: PathStore;
  /** Reads the stored record straight from the backend, bypassing the store. */
  peek: Peek;
  /**
   * Makes the store's own next loads fail the way its backend would: a 503
   * from fetch, a storage that throws, or a stored value that is not JSON.
   * Without it, the second session's faults are thrown by a wrapper instead.
   */
  breakLoad?: (kind: "transient" | "unusable") => void;
}

const KEY = "k";

/** Runs the clock until nothing is scheduled, or gives up after a long while. */
async function drain(store: LatencyStore) {
  for (let i = 0; i < 200; i++) {
    await vi.advanceTimersByTimeAsync(1000);
    if (vi.getTimerCount() === 0 && store.inFlight === 0) return;
  }
  throw new Error("the run never settled: timers or store operations still pending after 200 s");
}

/**
 * Awaits a promise whose progress depends on fake time, moving the clock in
 * small steps so it stops soon after the promise settles: a check made then
 * sees the state at that moment, not after every later timer has fired too.
 */
async function settle<T>(promise: Promise<T>): Promise<T> {
  let done = false;
  const tracked = promise.finally(() => {
    done = true;
  });
  await vi.advanceTimersByTimeAsync(0);
  for (let i = 0; i < 40_000 && !done; i++) await vi.advanceTimersByTimeAsync(5);
  if (!done) throw new Error("an operation never settled under fake time");
  return tracked;
}

/**
 * Runs one generated case and returns every property violation found. Fake
 * timers must be installed by the caller.
 */
export async function runCase(run: Run, target: Target, reached: Reached): Promise<string[]> {
  const violations: string[] = [];
  let events = 0;
  // The event count of the latest `completed` not yet followed by a new start.
  let finishedAt: number | null = null;
  // The event count of the latest top-level cancel the observer discards, not
  // yet followed by a new start. Under "onComplete" there is nothing to
  // discard (N2), so a cancel is not one.
  let discardedAt: number | null = null;
  const discards = run.cancelBehaviour === "discard" && run.strategy !== "onComplete";
  let completedCount = 0;
  let discardedCount = 0;
  const store = new LatencyStore(
    target.inner,
    run.delays,
    new Set(run.failAt),
    run.failDeletes,
    () => events,
    () => finishedAt,
    () => discardedAt
  );

  // --- the paths ---
  let completions = 0;
  const sub: PathDefinition = { id: "sub", steps: [{ id: "x0" }, { id: "x1" }] };
  const root: PathDefinition = {
    id: "root",
    completionBehaviour: run.completionBehaviour,
    steps: Array.from({ length: run.rootSteps }, (_, i) =>
      i === run.asyncGuardAt
        ? {
            id: `s${i}`,
            canMoveNext: async () => {
              await new Promise((r) => setTimeout(r, run.guardMs));
              return true;
            },
          }
        : { id: `s${i}` }
    ),
    onComplete: () => {
      completions++;
    },
  };
  const definitions = { root, sub };

  // --- bookkeeping, from an observer registered before persistence, so it
  // has seen each event before persistence acts on it ---
  let lastStartAt = 0;
  // The latest event that changed what an export would hold.
  let lastChangeAt = 0;
  let lastMatchAt = -1;
  let disposed = false;
  const exportedAt = new WeakMap<object, number>();

  const counter = (event: PathEvent) => {
    events++;
    if (event.type === "completed") {
      completedCount++;
      finishedAt = events;
      reached.completions++;
      if (store.inFlight > 0) reached.savesOverCompletion++;
    }
    if (event.type === "stateChanged" && event.cause === "start") {
      if (discardedAt !== null) reached.startsAfterDiscard++;
      finishedAt = null;
      discardedAt = null;
      lastStartAt = events;
    }
    if (event.type === "cancelled" && discards && !disposed) {
      discardedCount++;
      discardedAt = events;
      reached.discards++;
      if (store.inFlight > 0) reached.savesOverDiscard++;
    }
    if (event.type === "resumed") reached.subPaths++;
    if (event.type === "stateChanged" || event.type === "resumed") lastChangeAt = events;
    if (!disposed && matchesStrategy(run.strategy, event)) lastMatchAt = events;
  };

  const observer = persistence({
    store,
    key: KEY,
    strategy: run.strategy,
    debounceMs: run.debounceMs,
    cancelBehaviour: run.cancelBehaviour,
    onSaveError: () => {},
  });
  const engine = new PathEngine({ observers: [counter, observer] });
  const exportState = engine.exportState.bind(engine);
  engine.exportState = () => {
    const state = exportState();
    if (state) exportedAt.set(state, events);
    return state;
  };

  // P3 at every flush(), not only the last: once it resolves, the store holds
  // state at least as recent as the last change before the call. Not when a
  // write failed meanwhile (the next flush retries it), after dispose(), with
  // no active, unfinished path to save, or when the path completed or started
  // again while it waited (that session's record is correctly gone). Not under
  // "onComplete": it keeps an audit record only, and flush() saves nothing
  // mid-path (P4 checks that instead).
  const checkedFlush = async () => {
    const changedAt = lastChangeAt;
    const startedAt = lastStartAt;
    const completionsAtCall = reached.completions;
    const opsBefore = store.ops.length;
    const inFlightAtCall = store.ops.filter((o) => o.endedAt === null);
    const snapshot = engine.snapshot();
    const applies =
      run.strategy !== "onComplete" &&
      !disposed &&
      finishedAt === null &&
      snapshot !== null &&
      snapshot.status !== "completed";
    await observer.flush();
    const now = engine.snapshot();
    const stillActive = now !== null && now.status !== "completed";
    if (!applies || !stillActive || disposed || finishedAt !== null) return;
    if (lastStartAt !== startedAt || reached.completions !== completionsAtCall) return;
    if (store.ops.slice(opsBefore).some((o) => o.ok === false)) return;
    if (inFlightAtCall.some((o) => o.ok === false)) return;
    const stored = await target.peek();
    const age = stored ? latestAge(store, stored, exportedAt) : null;
    if (age === null || age < changedAt)
      violations.push(
        `P3: flush() resolved with the record at ${age === null ? "nothing" : `event ${age}`}, older than the change at event ${changedAt}`
      );
  };

  // A command on an engine with no active path throws synchronously; that is
  // the engine's contract, not a store property, so it is ignored here.
  const issue = (command: Command): Promise<unknown> => {
    try {
      switch (command.kind) {
        case "next":
          return engine.next();
        case "previous":
          return engine.previous();
        case "goToStep":
          return engine.goToStep(`s${command.pick % run.rootSteps}`);
        case "setData":
          return engine.setData("typed", command.value);
        case "startSubPath":
          return engine.startSubPath(sub, {});
        case "cancel":
          return engine.cancel();
        case "suspend":
          return engine.suspend();
        case "restart":
          return engine.restart();
        case "start":
          return engine.start(root, {});
        case "startOver": {
          const cancelled = engine.cancel();
          return Promise.all([cancelled, engine.start(root, {})]);
        }
        case "flush":
          return checkedFlush();
        case "dispose":
          disposed = true;
          observer.dispose();
          return Promise.resolve();
        case "advance":
          return vi.advanceTimersByTimeAsync(command.ms);
      }
    } catch {
      return Promise.resolve();
    }
  };

  // --- phase 1: the generated sequence ---
  await settle(engine.start(root, {}));
  const loose: Promise<unknown>[] = [];
  for (const { command, awaited } of run.steps) {
    const p = issue(command).catch(() => {});
    // Advancing the clock is always waited for: two advances at once would
    // race each other, which is not something an app can do.
    if (awaited || command.kind === "advance") await settle(p);
    else {
      loose.push(p);
      await vi.advanceTimersByTimeAsync(0);
    }
    // P1, checked as it happens: one store operation at a time.
    if (store.maxInFlight > 1) {
      violations.push(`P1: ${store.maxInFlight} store operations in flight at once`);
      break;
    }
  }
  await drain(store);
  await Promise.all(loose);
  await drain(store);

  const snap = engine.snapshot();
  const active = snap !== null && snap.status !== "completed";
  const anyFault = store.ops.some((o) => o.ok === false);
  reached.failedSaves += store.ops.filter((o) => o.kind === "save" && o.ok === false).length;
  if (run.debounceMs > 0 && store.ops.some((o) => o.kind === "save")) reached.debouncedSaves++;

  // P1 again, over the whole run.
  if (store.maxInFlight > 1 && !violations.some((v) => v.startsWith("P1")))
    violations.push(`P1: ${store.maxInFlight} store operations in flight at once`);

  // P2: in the order they landed, no save carries state older than the one
  // before it. Records built by the observer itself (the onComplete audit
  // record, the tombstone) are copies, not exports, and carry no age.
  const landed = store.ops
    .filter((o) => o.kind === "save" && o.endedAt !== null && o.state && exportedAt.has(o.state))
    .sort((a, b) => a.endedAt! - b.endedAt! || a.index - b.index);
  for (let i = 1; i < landed.length; i++) {
    const before = exportedAt.get(landed[i - 1].state!)!;
    const now = exportedAt.get(landed[i].state!)!;
    if (now < before)
      violations.push(`P2: save #${landed[i].index} landed after #${landed[i - 1].index} with older state`);
  }

  // P4 (strict, D3): once a path has completed, until a new start, nothing is
  // written except the completion delete, a tombstone after a failed delete,
  // or the onComplete strategy's single audit record. Not after dispose(): a
  // disposed observer never sees the completion, by contract.
  const audited = new Set<number>();
  store.ops.forEach((op, i) => {
    if (disposed || op.finishedAt === null || op.kind !== "save") return;
    const prev = store.ops[i - 1];
    if (prev?.kind === "delete" && prev.ok === false && op.state?._status === "completed") {
      // The tombstone stands in for the delete, so it keeps none of the data.
      if (Object.keys(op.state.data).length > 0 || op.state.pathStack.length > 0)
        violations.push(
          `P4: the tombstone after a failed delete kept the user's data (${describe(op.state)})`
        );
      return;
    }
    if (run.strategy === "onComplete" && op.state?._status === "completed" && !audited.has(op.finishedAt)) {
      audited.add(op.finishedAt); // the one audit record of this completion
      return;
    }
    violations.push(`P4: save #${op.index} started after the path completed (${describe(op.state ?? null)})`);
  });

  // Both the completion delete and the tombstone after it failed: the record
  // of the final step is left behind and there is nothing further the
  // observer can do. The at-rest halves of P4 do not apply.
  // Likewise after dispose(), which stops persistence by contract, so a path
  // that completes later is never seen to complete and its record stays. A
  // failed onComplete audit write is not an exception: that strategy writes
  // nothing resumable, so there is no earlier record for it to leave behind.
  const lostCompletion =
    disposed ||
    store.ops.some(
      (op, i) =>
        op.kind === "delete" &&
        op.ok === false &&
        store.ops[i + 1]?.kind === "save" &&
        store.ops[i + 1].ok === false
    );

  // P6 (strict): once a cancel is discarded, until a new start, nothing is
  // saved: not a queued save, not a debounced one, not a flush(). Except the
  // tombstone of an earlier completion whose delete failed, still queued: it
  // is marked completed and holds no data, and the discard deletes it next.
  store.ops.forEach((op, i) => {
    if (disposed || op.kind !== "save" || op.discardedAt === null) return;
    const prev = store.ops[i - 1];
    if (prev?.kind === "delete" && prev.ok === false && op.state?._status === "completed") return; // tombstone
    violations.push(`P6: save #${op.index} started after a discarded cancel (${describe(op.state ?? null)})`);
  });
  // P6: every delete is a completion delete or a discard, so there are never
  // more deletes than those. Under "keep", and under "onComplete", a cancel
  // deletes nothing. Counted rather than tagged: with "reset" or a restart,
  // the delete can start after the new session's start.
  const deletes = store.ops.filter((op) => op.kind === "delete").length;
  const allowed = (run.strategy === "onComplete" ? 0 : completedCount) + discardedCount;
  if (deletes > allowed)
    violations.push(
      `P6: ${deletes} deletes for ${completedCount} completions and ${discardedCount} discards`
    );
  // The discard delete failed: the cancelled path's record is left, and the
  // at-rest halves of P6 do not apply (a cancelled path is safe to resume).
  const lostDiscard = store.ops.some(
    (op) => op.kind === "delete" && op.discardedAt !== null && op.ok === false
  );

  // P4 under "onComplete": the strategy keeps an audit record, not a
  // resumable one, so every write it makes is that record, marked completed.
  if (run.strategy === "onComplete")
    for (const op of store.ops)
      if (op.kind === "save" && op.state?._status !== "completed")
        violations.push(`P4: onComplete wrote a resumable record (${describe(op.state ?? null)})`);

  // P3b: without a final flush, whatever the strategy saves on is stored. The
  // last event the strategy matched, after the latest start, must be covered
  // by a save that ran at or after it.
  const stored = await target.peek();
  if (active && !disposed && !anyFault && lastMatchAt >= lastStartAt && lastMatchAt > 0) {
    const age = stored ? latestAge(store, stored, exportedAt) : null;
    if (age === null || age < lastMatchAt)
      violations.push(
        `P3: the strategy saved on event ${lastMatchAt}, but the record at rest is from ${age === null ? "nothing" : `event ${age}`}`
      );
  }

  // P4 at rest: a finished path leaves no record, or one marked completed.
  if (finishedAt !== null && !lostCompletion && stored && stored._status !== "completed")
    violations.push(
      `P4: a finished path left a resumable record (step ${stored.currentStepIndex}, ${stored._status})`
    );

  // P6 at rest: a discarded path leaves no record.
  if (discardedAt !== null && !lostDiscard && stored)
    violations.push(`P6: a discarded path left a record (${describe(stored)})`);

  // --- phase 2: a final flush on a healthy store ---
  store.faults = false;
  if (!disposed) {
    await settle(observer.flush());
    // P3a: once flush() has resolved, the store holds what the engine holds.
    // Checked at once: a flush() that resolved before its write landed would
    // otherwise be covered by a debounce timer firing later.
    const after = await target.peek();
    if (active && run.strategy !== "onComplete") {
      const expected = exportState();
      if (!sameState(after, expected))
        violations.push(
          `P3: after flush() the store holds ${describe(after)} but the engine is at ${describe(expected)}`
        );
    }
    await drain(store);
    const rested = await target.peek();
    if (finishedAt !== null && !lostCompletion && rested && rested._status !== "completed")
      violations.push(`P4: flush() after completion left a resumable record (${describe(rested)})`);
    if (discardedAt !== null && !lostDiscard && rested)
      violations.push(`P6: flush() after a discarded cancel left a record (${describe(rested)})`);
  }

  // --- phase 3: a second session from the same store ---
  if (run.secondSession !== "none") {
    reached.secondSessions++;
    const before = await target.peek();
    const deletesBefore = store.ops.filter((o) => o.kind === "delete").length;
    let reader: PathStore = store;
    if (run.secondSession === "transient" || run.secondSession === "unusable") {
      const kind = run.secondSession;
      if (target.breakLoad) target.breakLoad(kind);
      else
        reader = {
          save: (k, s) => store.save(k, s),
          delete: (k) => store.delete(k),
          load: async () => {
            throw kind === "transient"
              ? new Error("HTTP 503: Service Unavailable")
              : new UnusableStateError("corrupt");
          },
        };
    }
    if (run.secondSession === "transient" && before) reached.transientLoads++;
    const completionsBefore = completions;
    const session = restoreOrStart({
      store: reader,
      key: KEY,
      path: root,
      pathDefinitions: definitions,
      onRestoreError: () => {},
    });
    // With no onLoadFailed, a store that could not be read rejects.
    const r = await settle(run.secondSession === "transient" ? session.catch(() => null) : session);
    await drain(store);

    // P5: a load that failed without reading the record never deletes it.
    if (run.secondSession === "transient") {
      if (store.ops.filter((o) => o.kind === "delete").length > deletesBefore)
        violations.push("P5: a transient load failure deleted the record");
      if (!sameState(await target.peek(), before))
        violations.push("P5: a transient load failure changed the record");
      // A path started here would save over the record it could not read.
      if (r) violations.push("P5: a path was started although the store could not be read");
    }

    if (!r) return violations;

    // P4 end to end: a finished path is never resumed, so it never submits twice.
    if (run.secondSession === "ok" && finishedAt !== null && !lostCompletion && r.restored)
      violations.push("P4: a finished path was resumed by the next session");
    // P6 end to end: a discarded path is never resumed.
    if (run.secondSession === "ok" && discardedAt !== null && !lostDiscard && r.restored)
      violations.push("P6: a discarded path was resumed by the next session");
    if (r.restored) {
      for (let i = 0; i < run.rootSteps + 2 && r.engine.snapshot(); i++) await settle(r.engine.next());
      if (finishedAt !== null && !lostCompletion && completions > completionsBefore)
        violations.push("P4: onComplete ran again after a finished path was restored");
    }
  }

  return violations;
}

/**
 * Event count of the export a stored record came from, or null if none
 * matches. A save still returning counts: a store may have written its
 * backend before its own promise settles (AsyncStorageStore awaits setItem).
 */
function latestAge(store: LatencyStore, stored: SerializedPathState, exportedAt: WeakMap<object, number>) {
  for (let i = store.ops.length - 1; i >= 0; i--) {
    const op = store.ops[i];
    if (op.kind === "save" && op.ok !== false && op.state && sameState(op.state, stored))
      return exportedAt.get(op.state) ?? null;
  }
  return null;
}

function sameState(a: SerializedPathState | null | undefined, b: SerializedPathState | null | undefined) {
  return JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
}

function describe(s: SerializedPathState | null) {
  return s ? `step ${s.currentStepIndex} (${s._status}, ${s.pathStack.length} below)` : "no record";
}
