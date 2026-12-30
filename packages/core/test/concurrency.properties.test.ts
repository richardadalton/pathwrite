import { AsyncLocalStorage } from "node:async_hooks";
import { isDeepStrictEqual } from "node:util";
import { describe, it, expect, beforeEach } from "vitest";
import fc from "fast-check";
import { PathEngine } from "@daltonr/pathwrite-core";
import type { PathDefinition, PathEvent, PathSnapshot, SerializedPathState } from "@daltonr/pathwrite-core";
import { captureExpectedConsole } from "#test-utils/console";
import { arbAction, arbOverlapScenario, buildPaths, perform } from "#test-utils/scenarios";
import type { Action, Scenario } from "#test-utils/scenarios";

/**
 * Invariants for workstream 5 (docs/proposals/concurrency.md): what happens
 * when calls overlap.
 *
 *   C1  the engine always settles, and every settled() promise resolves
 *   C2  a call dropped because a navigation is in flight does nothing
 *   C3  an accepted navigation is not lost: the end state is what the accepted
 *       calls give when made one at a time
 *   C4  a call superseded by start() / restart() emits nothing more and begins
 *       no further hook
 *   C5  an edit made in flight is not lost, and a completed path shows the
 *       data it completed with
 *   C6  every subscriber ends on the engine's current snapshot
 *
 * Calls are issued without awaiting them. Every async guard, hook and
 * shouldSkip stops at a pause, and the generated operations decide when each
 * pause is released, so fast-check chooses, and can shrink, the interleaving.
 * Some callbacks of superseded navigations are never released at all.
 *
 * Each call runs in its own async context, so a hook or an event can be traced
 * to the call that caused it however late it happens.
 */

type Call = Exclude<Action, { kind: "swapEngine" }> | { kind: "start"; value: number };

type Op =
  | { do: "call"; call: Call }
  /** Let everything that is not paused run as far as it can. */
  | { do: "flush" }
  /** Release one paused callback, then flush. */
  | { do: "release"; pick: number };

interface Run {
  scenario: Scenario;
  ops: Op[];
  /** Calls a subscriber makes from inside the nth stateChanged event. */
  inside: { event: number; call: Call }[];
  /** Whether the nth paused callback hangs for ever if its navigation is superseded. */
  hangs: boolean[];
}

const EDITS = new Set<Call["kind"]>(["setData", "resetStep"]);
const isStart = (c: Call) => c.kind === "start" || c.kind === "restart";

function arbRun(options: { edits: boolean }): fc.Arbitrary<Run> {
  const call = fc
    .oneof(
      { weight: 10, arbitrary: arbAction() as fc.Arbitrary<Call> },
      // Extra weight on next: completing a path needs a run of them.
      { weight: 6, arbitrary: fc.constant({ kind: "next" as const }) },
      { weight: 1, arbitrary: fc.nat(99).map((value) => ({ kind: "start" as const, value })) },
      { weight: 2, arbitrary: fc.nat(99).map((value) => ({ kind: "setData" as const, value })) }
    )
    .filter((c) => options.edits || !EDITS.has(c.kind));
  const op = fc.oneof(
    { weight: 5, arbitrary: call.map((c) => ({ do: "call" as const, call: c })) },
    { weight: 2, arbitrary: fc.constant({ do: "flush" as const }) },
    { weight: 5, arbitrary: fc.nat(9).map((pick) => ({ do: "release" as const, pick })) }
  );
  return fc.record({
    scenario: arbOverlapScenario(),
    // "max" because fast-check otherwise keeps arrays short, and few runs complete.
    ops: fc.array(op, { minLength: 1, maxLength: 24, size: "max" }),
    inside: fc.array(fc.record({ event: fc.nat(15), call }), { maxLength: 2 }),
    hangs: fc.array(fc.boolean(), { minLength: 1, maxLength: 6 }),
  });
}

/** Runs every microtask that can run. Nothing in the harness uses a timer. */
const flush = () => new Promise<void>((resolve) => setImmediate(resolve));

/** Everything observable about an engine, without the clock. */
function stateOf(engine: PathEngine) {
  const timeless = (o: object | null) => {
    if (!o) return o;
    const copy = { ...o } as Record<string, unknown>;
    delete copy.stepEnteredAt;
    delete copy.runId; // C3 compares two engines, whose runs never share an id
    return copy;
  };
  const exported = timeless(engine.exportState()) as Record<string, unknown> | null;
  if (exported) exported.pathStack = (exported.pathStack as object[]).map(timeless);
  return { exported, snapshot: timeless(engine.snapshot()) };
}

/** The committed data at one nesting depth, or null when the path there is not `pathId`. */
function dataAt(state: SerializedPathState, depth: number, pathId: string) {
  const at = [...state.pathStack, state][depth];
  return at && at.pathId === pathId ? at.data : null;
}

/** What the generator reached, so the suite can prove it is not vacuous. */
const newReach = () => ({
  dropped: 0,
  superseded: { validating: 0, leaving: 0, entering: 0, completing: 0 },
  editsInFlight: 0,
  editsChecked: 0,
  insideCalls: 0,
  hung: 0,
  skips: 0,
  completions: 0,
  cancelHookFailures: 0,
});
type Reach = ReturnType<typeof newReach>;

/**
 * The id of the call each hook and event belongs to. One instance for the
 * whole file: on Node 22 every AsyncLocalStorage ever used slows down every
 * later promise, so one per run made the suite quadratic.
 */
const owner = new AsyncLocalStorage<number>();

async function execute(run: Run, reach: Reach = newReach()): Promise<string[]> {
  const violations: string[] = [];
  const calls: Call[] = [];
  /** Calls the engine should act on, as far as public state can tell. Used by C3. */
  const accepted: Call[] = [];
  /** Id of the newest start() / restart(). A call with a lower id is superseded. */
  let newestStart = -1;
  let hooksBegun = 0;
  let emitted = 0;
  const superseded = (id: number) => id < newestStart;
  const nameOf = (id: number) => `${calls[id].kind}#${id}`;

  // --- the paths, with every callback paused and traced -------------------
  const paused: { id: number; hangs: boolean; release: () => void }[] = [];
  let pauses = 0;
  const { root, sub } = buildPaths(
    run.scenario,
    () => {},
    () =>
      new Promise<void>((release) => {
        paused.push({ id: owner.getStore()!, hangs: run.hangs[pauses++ % run.hangs.length], release });
      }),
    {
      began: (where) => {
        hooksBegun++;
        if (where === "root.onCancel" && run.scenario.pathCancel !== "ok") reach.cancelHookFailures++;
        const id = owner.getStore()!;
        if (superseded(id))
          violations.push(`C4 ${where} began for ${nameOf(id)} after ${nameOf(newestStart)}`);
      },
      run: () => {
        const id = owner.getStore()!;
        for (let i = id; i >= 0; i--) if (isStart(calls[i])) return i;
        return -1;
      },
    }
  );

  // --- the engine, with emission observed at its source -------------------
  const engine = new PathEngine();
  /** Edits made in flight and not yet checked, by nesting depth. */
  const edits = new Map<number, { pathId: string; stepId: string; value: number }>();
  let completedWith: Record<string, unknown> | null = null;

  const onEmit = (event: PathEvent) => {
    emitted++;
    const id = owner.getStore()!;
    if (superseded(id)) {
      const what = event.type === "stateChanged" ? `${event.type}:${event.cause}` : event.type;
      violations.push(`C4 ${what} emitted by ${nameOf(id)} after ${nameOf(newestStart)}`);
    }
    if (event.type === "completed") {
      reach.completions++;
      // D4: the snapshot, the event and what onComplete was given agree.
      if (completedWith && !isDeepStrictEqual(completedWith, event.data)) {
        violations.push(
          `C5 completed with ${JSON.stringify(event.data)} but shows ${JSON.stringify(completedWith)}`
        );
      }
      completedWith = null;
    }
    if (event.type !== "stateChanged") return edits.clear();
    if (event.type === "stateChanged" && event.cause === "complete") {
      completedWith = { ...event.snapshot.data };
      return edits.clear();
    }
    // A start replaces the path the edit was made on.
    if (event.snapshot.pending?.action === "start") return edits.clear();
    if (event.snapshot.pending) return;
    // The navigation has ended. What was typed while it ran must still be there.
    const state = engine.exportState();
    if (!state) return edits.clear();
    for (const [depth, edit] of edits) {
      const data = dataAt(state, depth, edit.pathId);
      if (!data) continue; // the path it was made on has ended
      reach.editsChecked++;
      if (data.n !== edit.value) {
        violations.push(`C5 typed ${edit.value} on ${edit.stepId}, committed ${String(data.n)}`);
        continue;
      }
      // D5: and resetStep() on the step this navigation entered keeps it.
      const isActive = depth === state.pathStack.length;
      if (!isActive || event.snapshot.error || event.snapshot.stepId === edit.stepId) continue;
      const fork = PathEngine.fromState(state, { root, sub });
      void fork.resetStep();
      const kept = fork.snapshot()?.data.n;
      if (kept !== edit.value)
        violations.push(`C5 typed ${edit.value} before ${event.snapshot.stepId}, reset to ${String(kept)}`);
    }
    edits.clear();
  };
  // `emit` is private, but nothing public shows an event at the moment it is
  // emitted, in the context of the call that caused it: a subscriber sees it
  // on delivery, which under D3 may be later and inside another call.
  const internals = engine as unknown as { emit(...events: PathEvent[]): void };
  if (typeof internals.emit !== "function") throw new Error("PathEngine.emit has moved: update this harness");
  const emit = internals.emit.bind(engine);
  internals.emit = (...events) => {
    events.forEach(onEmit);
    emit(...events);
  };

  // --- subscribers: one that acts, between two that only watch ------------
  const seen: (PathSnapshot | null)[] = [null, null];
  // Reads an event the way every adapter does.
  const watch = (i: number) => (event: PathEvent) => {
    seen[i] = "snapshot" in event ? event.snapshot : engine.snapshot();
  };
  engine.subscribe(watch(0));
  let stateChanges = 0;
  engine.subscribe((event) => {
    if (event.type !== "stateChanged") return;
    const n = stateChanges++;
    for (const { event: at, call } of run.inside) {
      if (at !== n) continue;
      reach.insideCalls++;
      issue(call);
    }
  });
  engine.subscribe(watch(1));

  const checkSubscribers = (when: string) => {
    const now = engine.snapshot();
    seen.forEach((last, i) => {
      if (!isDeepStrictEqual(last, now))
        violations.push(
          `C6 ${when}: subscriber ${i} has ${last?.stepId}/${JSON.stringify(last?.data)}/${last?.pending?.phase}, ` +
            `engine has ${now?.stepId}/${JSON.stringify(now?.data)}/${now?.pending?.phase}`
        );
    });
  };

  // --- issuing calls ------------------------------------------------------
  let waiting = 0;
  function issue(call: Call): void {
    const id = calls.push(call) - 1;
    const before = engine.snapshot();
    const pending = before?.pending ?? null;
    const dropped = pending !== null && !isStart(call) && !EDITS.has(call.kind);

    if (isStart(call)) {
      newestStart = id;
      if (pending) reach.superseded[pending.phase]++;
    }
    if (dropped) reach.dropped++;
    else if (before || isStart(call)) accepted.push(call);
    if (pending && before) {
      if (call.kind === "setData") {
        reach.editsInFlight++;
        edits.set(before.nestingLevel, { pathId: before.pathId, stepId: before.stepId, value: call.value });
      }
      if (call.kind === "resetStep") edits.delete(before.nestingLevel);
    }

    const stateBefore = dropped ? stateOf(engine) : null;
    const [hooksBefore, emittedBefore] = [hooksBegun, emitted];
    owner.run(id, () => {
      if (call.kind === "start") void engine.start(root, { n: call.value }).catch(() => {});
      else void perform(engine, sub, call);
    });
    if (dropped) {
      if (hooksBegun !== hooksBefore) violations.push(`C2 dropped ${nameOf(id)} began a hook`);
      if (emitted !== emittedBefore) violations.push(`C2 dropped ${nameOf(id)} emitted`);
      if (!isDeepStrictEqual(stateOf(engine), stateBefore))
        violations.push(`C2 dropped ${nameOf(id)} changed state`);
    }

    waiting++;
    void engine.settled().then(() => waiting--);
  }

  const releasable = () => paused.filter((p) => !(p.hangs && superseded(p.id)));
  const release = (p: (typeof paused)[number]) => {
    paused.splice(paused.indexOf(p), 1);
    p.release();
  };

  // --- the run ------------------------------------------------------------
  issue({ kind: "start", value: 0 });
  checkSubscribers("after start");
  for (const op of run.ops) {
    if (op.do === "call") {
      issue(op.call);
      checkSubscribers(`after ${op.call.kind}`);
      continue;
    }
    if (op.do === "release") {
      const ready = releasable();
      if (ready.length > 0) release(ready[op.pick % ready.length]);
    }
    await flush();
    checkSubscribers(`after ${op.do}`);
  }
  // Release everything, except callbacks of superseded navigations that hang.
  await flush();
  for (let i = 0; releasable().length > 0; i++) {
    if (i > 500) throw new Error("harness: the run never drains");
    release(releasable()[0]);
    await flush();
  }
  checkSubscribers("at the end");
  reach.hung += paused.length;

  // --- C1 -----------------------------------------------------------------
  const end = engine.snapshot();
  if (end?.pending) violations.push(`C1 still pending: ${JSON.stringify(end.pending)}`);
  if (end && !["idle", "completed", "error"].includes(end.status))
    violations.push(`C1 ended with status "${end.status}"`);
  if (waiting > 0) violations.push(`C1 ${waiting} settled() promise(s) never resolved`);

  // --- C3 -----------------------------------------------------------------
  // Everything before the newest start was superseded or replaced by it. What
  // is left, made one call at a time on a fresh engine, is the oracle. An
  // overlapping edit has no one place in that order, so runs with edits skip it.
  if (!calls.some((c) => EDITS.has(c.kind))) {
    const starts = accepted.filter((c): c is Extract<Call, { kind: "start" }> => c.kind === "start");
    const from = accepted.map(isStart).lastIndexOf(true);
    const oracle = new PathEngine();
    const paths = buildPaths(run.scenario, () => {});
    await oracle.start(paths.root, { n: starts[starts.length - 1].value }).catch(() => {});
    for (const call of accepted.slice(from + 1)) await perform(oracle, paths.sub, call as Action);
    const [actual, expected] = [stateOf(engine), stateOf(oracle)];
    if (!isDeepStrictEqual(actual, expected))
      violations.push(
        `C3 after ${accepted.map((c) => c.kind).join(", ")}: ` +
          `ended at ${JSON.stringify(actual.exported)}, expected ${JSON.stringify(expected.exported)}`
      );
  }

  reach.skips += end?.steps.length !== undefined && end.steps.length < run.scenario.root.length ? 1 : 0;
  return violations;
}

const RUNS = Number(process.env.CONCURRENCY_RUNS ?? 2000);

beforeEach(() => {
  captureExpectedConsole(["has an async shouldSkip", "Async guard detected on step"]);
});

describe("concurrency invariants (workstream 5)", () => {
  const holds = (invariant: string, options: { edits: boolean }) => async () => {
    await fc.assert(
      fc.asyncProperty(arbRun(options), async (run) => {
        const violations = (await execute(run)).filter((v) => v.startsWith(invariant));
        expect(violations, violations.slice(0, 5).join("\n")).toEqual([]);
      }),
      { numRuns: RUNS }
    );
  };
  // Generous: a run takes a few milliseconds, but CI machines are slower.
  const TIMEOUT = 60_000;

  it(
    "C1: the engine always settles, and so does every settled() promise",
    holds("C1", { edits: true }),
    TIMEOUT
  );
  it("C2: a dropped call does nothing", holds("C2", { edits: true }), TIMEOUT);
  it("C3: an accepted navigation is not lost", holds("C3", { edits: false }), TIMEOUT);
  it("C4: a superseded navigation is silent", holds("C4", { edits: true }), TIMEOUT);
  it("C5: an edit made in flight is not lost", holds("C5", { edits: true }), TIMEOUT);
  it("C6: every subscriber ends up to date", holds("C6", { edits: true }), TIMEOUT);

  it(
    "the generator reaches the states the invariants are about",
    async () => {
      // Its own sample, whose violations are ignored: a property above stops at
      // its first failure, so counting there would depend on what passes.
      const reach = newReach();
      await fc.assert(
        fc.asyncProperty(arbRun({ edits: true }), async (run) => {
          await execute(run, reach);
        }),
        // The rarest state, a completion that is superseded, turns up about six
        // times in a thousand runs. A sample of one thousand missed it once.
        { numRuns: 4000 }
      );
      const { superseded, ...counts } = reach;
      if (process.env.CONCURRENCY_REACH) console.log("reached", JSON.stringify(reach));
      for (const [what, count] of Object.entries({ ...counts, ...superseded }))
        expect(count, `never reached: ${what}`).toBeGreaterThan(0);
    },
    TIMEOUT
  );
});

// ---------------------------------------------------------------------------
// The defects that prompted the workstream, one example each. The properties
// above cover the space; these say plainly what was wrong.
// ---------------------------------------------------------------------------

describe("overlapping calls: known defects", () => {
  const deferred = <T = void>() => {
    let resolve!: (value: T) => void;
    const promise = new Promise<T>((r) => (resolve = r));
    return { promise, resolve };
  };

  it("B1: a navigation abandoned during shouldSkip does not enter the step", async () => {
    const skip = deferred<boolean>();
    const entered: string[] = [];
    const engine = new PathEngine();
    await engine.start({
      id: "p",
      steps: [
        { id: "a" },
        { id: "b", shouldSkip: () => skip.promise, onEnter: () => void entered.push("b") },
        { id: "c", onEnter: () => void entered.push("c") },
      ],
    });
    const abandoned = engine.next();
    await flush();
    expect(engine.snapshot()?.pending).toEqual({ action: "next", phase: "entering" });
    await engine.restart();
    skip.resolve(true);
    await abandoned;
    expect(entered).toEqual([]);
  });

  it("B2: restart() from a phase event stops the hook that phase was about to run", async () => {
    const guard: string[] = [];
    const engine = new PathEngine();
    await engine.start({
      id: "p",
      steps: [{ id: "a", canMoveNext: () => (guard.push("a"), true) }, { id: "b" }],
    });
    let restarted = false;
    engine.subscribe((e) => {
      if (restarted || e.type !== "stateChanged" || e.snapshot.pending?.phase !== "validating") return;
      restarted = true;
      void engine.restart();
    });
    await engine.next();
    await engine.settled();
    expect(restarted).toBe(true);
    expect(guard).toEqual([]);
    expect(engine.snapshot()?.stepId).toBe("a");
  });

  it("B3: start(B) from inside start(A)'s event supersedes A", async () => {
    const entered: string[] = [];
    const path = (id: string): PathDefinition => ({
      id,
      steps: [{ id: `${id}1`, onEnter: () => void entered.push(id) }],
    });
    const engine = new PathEngine();
    await engine.start(path("first"));
    entered.length = 0;
    let nested = false;
    engine.subscribe((e) => {
      if (nested || e.type !== "stateChanged" || e.cause !== "start") return;
      nested = true;
      void engine.start(path("B"));
    });
    await engine.start(path("A"));
    await engine.settled();
    expect(nested).toBe(true);
    expect(entered).toEqual(["B"]);
    expect(engine.snapshot()?.pathId).toBe("B");
  });

  it("B4: settled() resolves when previous() finds every earlier step skipped", async () => {
    const leave = deferred();
    const engine = new PathEngine();
    await engine.start({
      id: "p",
      steps: [
        { id: "a", shouldSkip: () => true },
        { id: "b", onLeave: () => leave.promise },
      ],
    });
    const previous = engine.previous();
    let settled = false;
    void engine.settled().then(() => (settled = true));
    leave.resolve();
    await previous;
    await flush();
    expect(engine.snapshot()?.stepId).toBe("b");
    expect(settled).toBe(true);
  });

  it("B5: a subscriber that acts does not leave later subscribers on an old snapshot", async () => {
    const engine = new PathEngine();
    engine.subscribe((e) => {
      if (e.type === "stateChanged" && e.cause === "next" && !e.snapshot.pending) void engine.setData("x", 1);
    });
    let last: PathSnapshot | null = null;
    engine.subscribe((e) => {
      if (e.type === "stateChanged") last = e.snapshot;
    });
    await engine.start({ id: "p", steps: [{ id: "a" }, { id: "b" }] });
    await engine.next();
    expect(engine.snapshot()?.data).toEqual({ x: 1 });
    expect(last).toEqual(engine.snapshot());
  });

  it("B5: restart() from the completing event does not put 'completed' after the new start", async () => {
    const engine = new PathEngine();
    await engine.start({ id: "p", steps: [{ id: "a" }] });
    engine.subscribe((e) => {
      if (e.type === "stateChanged" && e.cause === "complete") void engine.restart();
    });
    const order: string[] = [];
    engine.subscribe((e) => order.push(e.type === "stateChanged" ? e.cause : e.type));
    await engine.next();
    await engine.settled();
    expect(order).toContain("completed");
    expect(order).toContain("start");
    expect(order.indexOf("completed")).toBeLessThan(order.indexOf("start"));
  });

  it("B5: restart() from the suspending event does not put 'suspended' after the new start", async () => {
    const engine = new PathEngine();
    await engine.start({ id: "p", steps: [{ id: "a" }] });
    engine.subscribe((e) => {
      if (e.type === "stateChanged" && e.cause === "suspend") void engine.restart();
    });
    const order: string[] = [];
    engine.subscribe((e) => order.push(e.type === "stateChanged" ? e.cause : e.type));
    await engine.suspend();
    await engine.settled();
    expect(order).toContain("suspended");
    expect(order).toContain("start");
    expect(order.indexOf("suspended")).toBeLessThan(order.indexOf("start"));
  });

  it("B6: resetStep() keeps what was typed while the step was being entered", async () => {
    const enter = deferred();
    const engine = new PathEngine();
    await engine.start(
      { id: "p", steps: [{ id: "a" }, { id: "b", onEnter: () => enter.promise }] },
      { x: 0 }
    );
    const next = engine.next();
    await flush();
    await engine.setData("x", 7);
    enter.resolve();
    await next;
    expect(engine.snapshot()).toMatchObject({ stepId: "b", data: { x: 7 }, isDirty: false });
    await engine.resetStep();
    expect(engine.snapshot()?.data).toEqual({ x: 7 });
  });

  it("B7: an async guard may read snapshot() without being called again", async () => {
    let calls = 0;
    const engine = new PathEngine();
    await engine.start({
      id: "p",
      steps: [
        { id: "a" },
        {
          id: "b",
          canMovePrevious: async () => {
            calls++;
            // Bounded: left to recurse, the stack overflow can kill the process
            // and take every other test in the file with it.
            if (calls < 20) engine.snapshot();
            return true;
          },
        },
      ],
    });
    await engine.next();
    expect(calls).toBe(1);
  });

  it("B7: fieldErrors may read snapshot() without being called again", async () => {
    let depth = 0;
    let deepest = 0;
    const engine = new PathEngine();
    await engine.start({
      id: "p",
      steps: [
        {
          id: "a",
          fieldErrors: () => {
            deepest = Math.max(deepest, ++depth);
            if (depth < 20) engine.snapshot();
            depth--;
            return { name: "Required." };
          },
        },
      ],
    });
    expect(deepest).toBe(1);
    expect(engine.snapshot()?.fieldErrors).toEqual({ name: "Required." });
  });

  it("B6: a key a hook patched keeps the hook's value, and resets to what it was before onEnter", async () => {
    const enter = deferred();
    const engine = new PathEngine();
    await engine.start(
      {
        id: "p",
        steps: [{ id: "a" }, { id: "b", onEnter: async () => (await enter.promise, { x: "hook" }) }],
      },
      { x: "initial", y: "initial" }
    );
    const next = engine.next();
    await flush();
    await engine.setData("x", "typed");
    await engine.setData("y", "typed");
    enter.resolve();
    await next;
    expect(engine.snapshot()?.data).toEqual({ x: "hook", y: "typed" });
    await engine.resetStep();
    expect(engine.snapshot()?.data).toEqual({ x: "initial", y: "typed" });
  });

  it("B6: resetStep() still undoes an edit made on the step while a blocked or failed next() ran", async () => {
    for (const outcome of [false, new Error("guard failed")]) {
      const guard = deferred();
      const engine = new PathEngine();
      await engine.start(
        {
          id: "p",
          steps: [
            {
              id: "a",
              canMoveNext: async () => {
                await guard.promise;
                if (outcome instanceof Error) throw outcome;
                return outcome;
              },
            },
            { id: "b" },
          ],
        },
        { x: 0 }
      );
      const next = engine.next();
      await engine.setData("x", 7);
      guard.resolve();
      await next;
      expect(engine.snapshot()).toMatchObject({ stepId: "a", data: { x: 7 }, isDirty: true });
      await engine.resetStep();
      expect(engine.snapshot()?.data).toEqual({ x: 0 });
    }
  });

  it("D4: an edit made while onComplete runs is kept if onComplete fails", async () => {
    const submit = deferred();
    const engine = new PathEngine();
    await engine.start(
      {
        id: "p",
        steps: [{ id: "a" }],
        onComplete: async () => {
          await submit.promise;
          throw new Error("submit failed");
        },
      },
      { x: 0 }
    );
    const next = engine.next();
    await flush();
    await engine.setData("x", 7);
    submit.resolve();
    await next;
    expect(engine.snapshot()).toMatchObject({ status: "error", data: { x: 7 } });
  });

  it("D4: a completed path shows the data onComplete was given, not a later edit", async () => {
    const submit = deferred();
    let submitted: unknown;
    const engine = new PathEngine();
    await engine.start(
      {
        id: "p",
        steps: [{ id: "a" }],
        onComplete: (data) => {
          submitted = data;
          return submit.promise;
        },
      },
      { x: 0 }
    );
    const next = engine.next();
    await flush();
    await engine.setData("x", 7);
    submit.resolve();
    await next;
    expect(engine.snapshot()?.status).toBe("completed");
    expect(submitted).toEqual({ x: 0 });
    expect(engine.snapshot()?.data).toEqual(submitted);
  });
});
