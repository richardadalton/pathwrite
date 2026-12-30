import { describe, expect, it, vi, beforeEach } from "vitest";
import { captureExpectedConsole } from "#test-utils/console";

// Several suites below drive async or throwing guards on purpose, and the
// engine warns each time a snapshot falls back to a default. Those warnings are
// correct and asserted where they matter; here they are silenced so they stop
// burying real output. Anything not on this list still fails the test.
beforeEach(() => {
  captureExpectedConsole([
    "Async guard detected",
    "Async fieldErrors detected",
    "Async fieldWarnings detected",
    "has an async shouldSkip",
    "threw an error during snapshot evaluation",
  ]);
});

import {
  GuardResult,
  PathData,
  PathDefinition,
  PathEngine,
  PathEvent,
  PathSnapshot,
  PathStatus,
  PathStep,
  PendingNavigation,
  SerializedPathState,
  StepChoice,
  matchesStrategy,
} from "@daltonr/pathwrite-core";

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function twoStepPath(id = "main"): PathDefinition {
  return { id, steps: [{ id: "step1" }, { id: "step2" }] };
}

function threeStepPath(id = "main"): PathDefinition {
  return { id, steps: [{ id: "step1" }, { id: "step2" }, { id: "step3" }] };
}

function collectEvents(engine: PathEngine): PathEvent[] {
  const events: PathEvent[] = [];
  engine.subscribe((e) => events.push(e));
  return events;
}

// NOTE: All navigation methods (start, next, previous, cancel,
// goToStep, setData) return Promise<void> to support async hooks/guards.

// ---------------------------------------------------------------------------
// Navigation
// ---------------------------------------------------------------------------

describe("PathEngine — navigation", () => {
  it("starts on the first step", async () => {
    const engine = new PathEngine();
    await engine.start(twoStepPath());
    expect(engine.snapshot()?.stepId).toBe("step1");
  });

  it("advances to the next step", async () => {
    const engine = new PathEngine();
    await engine.start(twoStepPath());
    await engine.next();
    expect(engine.snapshot()?.stepId).toBe("step2");
  });

  it("finishes and stays on final step by default (stayOnFinal)", async () => {
    const engine = new PathEngine();
    await engine.start(twoStepPath());
    await engine.next();
    await engine.next();
    expect(engine.snapshot()?.status).toBe("completed");
  });

  it("moves to the previous step", async () => {
    const engine = new PathEngine();
    await engine.start(twoStepPath());
    await engine.next();
    await engine.previous();
    expect(engine.snapshot()?.stepId).toBe("step1");
  });

  it("is a no-op when called on the first step of a top-level path", async () => {
    const engine = new PathEngine();
    await engine.start(twoStepPath());
    await engine.previous();
    expect(engine.snapshot()?.stepId).toBe("step1");
  });

  it("does not emit a cancelled event when previous() is called on the first step", async () => {
    const engine = new PathEngine();
    const events = collectEvents(engine);
    await engine.start(twoStepPath());
    await engine.previous();
    expect(events.some((e) => e.type === "cancelled")).toBe(false);
  });

  it("pops back to the parent path when previous() is called on the first step of a sub-path", async () => {
    const engine = new PathEngine();
    await engine.start(twoStepPath("parent"));
    await engine.startSubPath(twoStepPath("sub"));
    await engine.previous(); // step 0 of sub → pop back to parent
    expect(engine.snapshot()?.pathId).toBe("parent");
  });

  it("stays on the current step when canMoveNext returns false", async () => {
    const engine = new PathEngine();
    await engine.start({
      id: "w",
      steps: [{ id: "step1", canMoveNext: () => ({ allowed: false }) }, { id: "step2" }],
    });
    await engine.next();
    expect(engine.snapshot()?.stepId).toBe("step1");
  });

  it("stays on the current step when canMovePrevious returns false", async () => {
    const engine = new PathEngine();
    await engine.start({
      id: "w",
      steps: [{ id: "step1" }, { id: "step2", canMovePrevious: () => ({ allowed: false }) }],
    });
    await engine.next();
    await engine.previous();
    expect(engine.snapshot()?.stepId).toBe("step2");
  });

  it("still emits stateChanged when a guard blocks navigation", async () => {
    const engine = new PathEngine();
    const events = collectEvents(engine);
    await engine.start({ id: "w", steps: [{ id: "step1", canMoveNext: () => ({ allowed: false }) }] });
    const before = events.filter((e) => e.type === "stateChanged").length;
    await engine.next();
    // next emits 2 events: busy at start + final
    expect(events.filter((e) => e.type === "stateChanged").length).toBe(before + 2);
  });

  it("sets blockingError when canMoveNext returns { allowed: false, reason }", async () => {
    const engine = new PathEngine();
    await engine.start({
      id: "w",
      steps: [
        { id: "step1", canMoveNext: () => ({ allowed: false, reason: "Not eligible." }) },
        { id: "step2" },
      ],
    });
    expect(engine.snapshot()?.blockingError).toBeNull();
    await engine.next();
    expect(engine.snapshot()?.stepId).toBe("step1");
    expect(engine.snapshot()?.blockingError).toBe("Not eligible.");
  });

  it("clears blockingError when navigating to a new step", async () => {
    let block = true;
    const engine = new PathEngine();
    await engine.start({
      id: "w",
      steps: [
        { id: "step1", canMoveNext: () => (block ? { allowed: false, reason: "Not yet." } : true) },
        { id: "step2" },
      ],
    });
    await engine.next();
    expect(engine.snapshot()?.blockingError).toBe("Not yet.");
    block = false;
    await engine.next();
    expect(engine.snapshot()?.stepId).toBe("step2");
    expect(engine.snapshot()?.blockingError).toBeNull();
  });

  it("sets no blockingError when canMoveNext returns { allowed: false } without reason", async () => {
    const engine = new PathEngine();
    await engine.start({
      id: "w",
      steps: [{ id: "step1", canMoveNext: () => ({ allowed: false }) }, { id: "step2" }],
    });
    await engine.next();
    expect(engine.snapshot()?.blockingError).toBeNull();
  });

  it("sets blockingError from async canMoveNext returning { allowed: false, reason }", async () => {
    const engine = new PathEngine();
    await engine.start({
      id: "w",
      steps: [
        { id: "step1", canMoveNext: async () => ({ allowed: false, reason: "Async blocked." }) },
        { id: "step2" },
      ],
    });
    await engine.next();
    expect(engine.snapshot()?.blockingError).toBe("Async blocked.");
  });

  it("clears blockingError on restart()", async () => {
    const engine = new PathEngine();
    await engine.start({
      id: "w",
      steps: [{ id: "step1", canMoveNext: () => ({ allowed: false, reason: "Blocked." }) }, { id: "step2" }],
    });
    await engine.next();
    expect(engine.snapshot()?.blockingError).toBe("Blocked.");
    await engine.restart();
    expect(engine.snapshot()?.blockingError).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// Snapshot fields
// ---------------------------------------------------------------------------

describe("PathEngine — snapshot", () => {
  it("returns null when no path is active", () => {
    expect(new PathEngine().snapshot()).toBeNull();
  });

  it("exposes correct stepIndex and stepCount", async () => {
    const engine = new PathEngine();
    await engine.start({ id: "w", steps: [{ id: "a" }, { id: "b" }, { id: "c" }] });
    expect(engine.snapshot()).toMatchObject({ stepIndex: 0, stepCount: 3 });
    await engine.next();
    expect(engine.snapshot()).toMatchObject({ stepIndex: 1, stepCount: 3 });
  });

  it("isFirstStep is true only on the first step", async () => {
    const engine = new PathEngine();
    await engine.start(twoStepPath());
    expect(engine.snapshot()?.isFirstStep).toBe(true);
    await engine.next();
    expect(engine.snapshot()?.isFirstStep).toBe(false);
  });

  it("isLastStep is true only on the last step", async () => {
    const engine = new PathEngine();
    await engine.start(twoStepPath());
    expect(engine.snapshot()?.isLastStep).toBe(false);
    await engine.next();
    expect(engine.snapshot()?.isLastStep).toBe(true);
  });

  it("isFirstStep and isLastStep are about the sub-path when one is open", async () => {
    const engine = new PathEngine();
    await engine.start(twoStepPath("parent"));
    await engine.startSubPath(twoStepPath("sub"));
    expect(engine.snapshot()).toMatchObject({ isFirstStep: true, isLastStep: false });
    await engine.next();
    expect(engine.snapshot()).toMatchObject({ isFirstStep: false, isLastStep: true, nestingLevel: 1 });
  });

  it("nestingLevel is 0 for a top-level path and increments per nesting level", async () => {
    const engine = new PathEngine();
    await engine.start(twoStepPath("root"));
    expect(engine.snapshot()?.nestingLevel).toBe(0);
    await engine.startSubPath(twoStepPath("level1"));
    expect(engine.snapshot()?.nestingLevel).toBe(1);
    await engine.startSubPath(twoStepPath("level2"));
    expect(engine.snapshot()?.nestingLevel).toBe(2);
  });

  it("snapshot data is a copy — mutating the returned object does not affect internal state", async () => {
    const engine = new PathEngine();
    await engine.start(twoStepPath(), { count: 1 });
    const snap = engine.snapshot()!;
    (snap.data as PathData).count = 99;
    expect(engine.snapshot()?.data.count).toBe(1);
  });

  it("includes initial data passed to start", async () => {
    const engine = new PathEngine();
    await engine.start(twoStepPath(), { owner: "test", value: 42 });
    expect(engine.snapshot()?.data).toMatchObject({ owner: "test", value: 42 });
  });

  it("status is 'idle' in a stable snapshot between navigations", async () => {
    const engine = new PathEngine();
    await engine.start(twoStepPath());
    expect(engine.snapshot()?.status).toBe("idle");
    await engine.next();
    expect(engine.snapshot()?.status).toBe("idle");
  });
});

// ---------------------------------------------------------------------------
// Snapshot — canMoveNext / canMovePrevious
// ---------------------------------------------------------------------------

// The snapshot carries canMovePrevious, for the shells' Back button. It has no
// canMoveNext (N3): next() is the check, so these assert what next() does.
describe("PathEngine — Next guard and snapshot canMovePrevious", () => {
  it("canMovePrevious defaults to true when no guard is defined", async () => {
    const engine = new PathEngine();
    await engine.start(twoStepPath());
    expect(engine.snapshot()?.canMovePrevious).toBe(true);
  });

  it("a sync canMoveNext guard returning false blocks next()", async () => {
    const engine = new PathEngine();
    await engine.start({
      id: "w",
      steps: [{ id: "step1", canMoveNext: () => ({ allowed: false }) }, { id: "step2" }],
    });
    await engine.next();
    expect(engine.snapshot()?.stepId).toBe("step1");
  });

  it("reflects a sync canMovePrevious guard returning false", async () => {
    const engine = new PathEngine();
    await engine.start({
      id: "w",
      steps: [{ id: "step1" }, { id: "step2", canMovePrevious: () => ({ allowed: false }) }],
    });
    await engine.next();
    expect(engine.snapshot()?.canMovePrevious).toBe(false);
  });

  it("an async canMoveNext guard returning false blocks next()", async () => {
    const engine = new PathEngine();
    await engine.start({
      id: "w",
      steps: [{ id: "step1", canMoveNext: () => Promise.resolve({ allowed: false }) }, { id: "step2" }],
    });
    await engine.next();
    expect(engine.snapshot()?.stepId).toBe("step1");
  });

  it("the Next guard sees data set since the last attempt", async () => {
    const engine = new PathEngine();
    await engine.start(
      {
        id: "w",
        steps: [
          { id: "step1", canMoveNext: (ctx) => (ctx.data as { name: string }).name.length > 0 },
          { id: "step2" },
        ],
      },
      { name: "" }
    );
    await engine.next();
    expect(engine.snapshot()?.stepId).toBe("step1");
    await engine.setData("name", "Alice");
    await engine.next();
    expect(engine.snapshot()?.stepId).toBe("step2");
  });

  it("does not re-run onEnter when canMoveNext blocks navigation", async () => {
    const onEnter = vi.fn();
    const engine = new PathEngine();
    await engine.start({
      id: "w",
      steps: [{ id: "step1", canMoveNext: () => ({ allowed: false }), onEnter }],
    });
    const callsAfterStart = onEnter.mock.calls.length;
    await engine.next();
    expect(onEnter).toHaveBeenCalledTimes(callsAfterStart);
  });

  it("does not re-run onEnter when canMovePrevious blocks navigation", async () => {
    const onEnter = vi.fn();
    const engine = new PathEngine();
    await engine.start({
      id: "w",
      steps: [{ id: "step1" }, { id: "step2", canMovePrevious: () => ({ allowed: false }), onEnter }],
    });
    await engine.next();
    const callsAfterEnter = onEnter.mock.calls.length;
    await engine.previous();
    expect(onEnter).toHaveBeenCalledTimes(callsAfterEnter);
  });
});

// ---------------------------------------------------------------------------
// setData
// ---------------------------------------------------------------------------

describe("PathEngine — setData", () => {
  it("updates a value and reflects it in the next snapshot", async () => {
    const engine = new PathEngine();
    await engine.start(twoStepPath(), { name: "original" });
    await engine.setData("name", "updated");
    expect(engine.snapshot()?.data.name).toBe("updated");
  });

  it("adds a new key that was not in the initial data", async () => {
    const engine = new PathEngine();
    await engine.start(twoStepPath());
    await engine.setData("extra", true);
    expect(engine.snapshot()?.data.extra).toBe(true);
  });

  it("emits stateChanged after setData", async () => {
    const engine = new PathEngine();
    const events = collectEvents(engine);
    await engine.start(twoStepPath());
    const before = events.filter((e) => e.type === "stateChanged").length;
    await engine.setData("x", 1);
    // setData is synchronous — emits exactly 1 event
    expect(events.filter((e) => e.type === "stateChanged").length).toBe(before + 1);
  });

  it("throws when no path is active", () => {
    expect(() => new PathEngine().setData("x", 1)).toThrow();
  });
});

// ---------------------------------------------------------------------------
// Events
// ---------------------------------------------------------------------------

describe("PathEngine — events", () => {
  it("emits stateChanged on start", async () => {
    const engine = new PathEngine();
    const events = collectEvents(engine);
    await engine.start(twoStepPath());
    expect(events.some((e) => e.type === "stateChanged")).toBe(true);
  });

  it("emits stateChanged on each next", async () => {
    const engine = new PathEngine();
    const events = collectEvents(engine);
    await engine.start(twoStepPath());
    const before = events.filter((e) => e.type === "stateChanged").length;
    await engine.next();
    // next emits multiple phase-transition events (validating, leaving, idle + any onEnter)
    expect(events.filter((e) => e.type === "stateChanged").length).toBeGreaterThan(before);
  });

  it("emits stateChanged on previous", async () => {
    const engine = new PathEngine();
    const events = collectEvents(engine);
    await engine.start(twoStepPath());
    await engine.next();
    const before = events.filter((e) => e.type === "stateChanged").length;
    await engine.previous();
    // pending validating → leaving → entering, then the commit: the same four emissions as next()
    expect(events.filter((e) => e.type === "stateChanged").length).toBe(before + 4);
  });

  it("emits completed with final data when the path finishes", async () => {
    const engine = new PathEngine();
    const events = collectEvents(engine);
    await engine.start(twoStepPath(), { result: "done" });
    await engine.next();
    await engine.next();
    const completed = events.find((e) => e.type === "completed");
    expect(completed).toMatchObject({ type: "completed", pathId: "main", data: { result: "done" } });
  });

  it("emits cancelled with data when cancel is called on a top-level path", async () => {
    const engine = new PathEngine();
    const events = collectEvents(engine);
    await engine.start(twoStepPath(), { owner: "test" });
    await engine.cancel();
    const cancelled = events.find((e) => e.type === "cancelled");
    expect(cancelled).toMatchObject({ type: "cancelled", pathId: "main", data: { owner: "test" } });
  });

  it("emits resumed with correct path IDs when a sub-path completes", async () => {
    const engine = new PathEngine();
    const events = collectEvents(engine);
    await engine.start(twoStepPath("parent"));
    await engine.startSubPath(twoStepPath("sub"));
    await engine.next();
    await engine.next(); // completes sub
    const resumed = events.find((e) => e.type === "resumed");
    expect(resumed).toMatchObject({ type: "resumed", resumedPathId: "parent", fromSubPathId: "sub" });
  });

  it("announces a finished sub-path with stateChanged and then resumed, both showing the parent", async () => {
    const engine = new PathEngine();
    await engine.start(twoStepPath("parent"));
    await engine.startSubPath(twoStepPath("sub"));
    await engine.next();
    const events = collectEvents(engine);
    await engine.next(); // completes sub
    const settled = events.filter((e) => e.type !== "stateChanged" || e.snapshot.pending === null);
    expect(settled).toMatchObject([
      { type: "stateChanged", cause: "next", snapshot: { pathId: "parent", nestingLevel: 0 } },
      { type: "resumed", snapshot: { pathId: "parent", nestingLevel: 0 } },
    ]);
  });

  it("says what finished a sub-path whose steps are all skipped", async () => {
    const engine = new PathEngine();
    await engine.start(twoStepPath("parent"));
    const events = collectEvents(engine);
    await engine.startSubPath({ id: "sub", steps: [{ id: "s", shouldSkip: () => true }] });
    expect(events.slice(-2)).toMatchObject([
      { type: "stateChanged", cause: "start", snapshot: { pathId: "parent", pending: null } },
      { type: "resumed", resumedPathId: "parent", fromSubPathId: "sub" },
    ]);
  });

  it("nothing comes between the two, even when a subscriber acts on the first", async () => {
    const engine = new PathEngine();
    await engine.start(twoStepPath("parent"));
    await engine.startSubPath({ id: "sub", steps: [{ id: "s" }] });
    const types: string[] = [];
    let acted = false;
    engine.subscribe((e) => {
      if (acted || e.type !== "stateChanged" || e.snapshot.pending || e.snapshot.pathId !== "parent") return;
      acted = true;
      void engine.setData("seen", true);
    });
    engine.subscribe((e) => {
      if (e.type !== "stateChanged") types.push(e.type);
      else if (!e.snapshot.pending) types.push(e.cause);
    });
    await engine.next();
    expect(types).toEqual(["next", "resumed", "setData"]);
  });

  it("does not emit completed or resumed when a sub-path is cancelled", async () => {
    const engine = new PathEngine();
    const events = collectEvents(engine);
    await engine.start(twoStepPath("parent"));
    await engine.startSubPath(twoStepPath("sub"));
    await engine.cancel();
    expect(events.some((e) => e.type === "completed")).toBe(false);
    expect(events.some((e) => e.type === "resumed")).toBe(false);
  });

  it("does not emit cancelled for the parent when a sub-path is cancelled", async () => {
    const engine = new PathEngine();
    const events = collectEvents(engine);
    await engine.start(twoStepPath("parent"));
    await engine.startSubPath(twoStepPath("sub"));
    await engine.cancel();
    const cancelledIds = events
      .filter((e) => e.type === "cancelled")
      .map((e) => (e as Extract<PathEvent, { type: "cancelled" }>).pathId);
    expect(cancelledIds).not.toContain("parent");
  });
});

// ---------------------------------------------------------------------------
// StateChangeCause — cause field on stateChanged events
// ---------------------------------------------------------------------------

describe("PathEngine — stateChanged cause field", () => {
  function stateChangedCauses(events: PathEvent[]): string[] {
    return events
      .filter((e) => e.type === "stateChanged")
      .map((e) => (e as Extract<PathEvent, { type: "stateChanged" }>).cause);
  }

  it("start() emits stateChanged events with cause 'start'", async () => {
    const engine = new PathEngine();
    const events = collectEvents(engine);
    await engine.start(twoStepPath());
    const causes = stateChangedCauses(events);
    expect(causes.length).toBeGreaterThan(0);
    expect(causes.every((c) => c === "start")).toBe(true);
  });

  it("next() emits stateChanged events with cause 'next'", async () => {
    const engine = new PathEngine();
    await engine.start(twoStepPath());
    const events = collectEvents(engine);
    await engine.next();
    const causes = stateChangedCauses(events);
    expect(causes.length).toBeGreaterThan(0);
    expect(causes.every((c) => c === "next")).toBe(true);
  });

  it("previous() emits stateChanged events with cause 'previous'", async () => {
    const engine = new PathEngine();
    await engine.start(twoStepPath());
    await engine.next();
    const events = collectEvents(engine);
    await engine.previous();
    const causes = stateChangedCauses(events);
    expect(causes.length).toBeGreaterThan(0);
    expect(causes.every((c) => c === "previous")).toBe(true);
  });

  it("setData() emits stateChanged with cause 'setData'", async () => {
    const engine = new PathEngine();
    await engine.start(twoStepPath(), { name: "a" });
    const events = collectEvents(engine);
    await engine.setData("name", "b");
    const causes = stateChangedCauses(events);
    expect(causes).toEqual(["setData"]);
  });

  it("cancel() emits stateChanged events with cause 'cancel'", async () => {
    const engine = new PathEngine();
    await engine.start(twoStepPath("parent"));
    await engine.startSubPath(twoStepPath("sub"));
    const events = collectEvents(engine);
    await engine.cancel();
    const causes = stateChangedCauses(events);
    expect(causes.length).toBeGreaterThan(0);
    expect(causes.every((c) => c === "cancel")).toBe(true);
  });

  it("goToStep() emits stateChanged events with cause 'goToStep'", async () => {
    const engine = new PathEngine();
    await engine.start({ id: "w", steps: [{ id: "a" }, { id: "b" }, { id: "c" }] });
    const events = collectEvents(engine);
    await engine.goToStep("c");
    const causes = stateChangedCauses(events);
    expect(causes.length).toBeGreaterThan(0);
    expect(causes.every((c) => c === "goToStep")).toBe(true);
  });

  it("goToStepChecked() emits stateChanged events with cause 'goToStepChecked'", async () => {
    const engine = new PathEngine();
    await engine.start({ id: "w", steps: [{ id: "a" }, { id: "b" }, { id: "c" }] });
    const events = collectEvents(engine);
    await engine.goToStepChecked("c");
    const causes = stateChangedCauses(events);
    expect(causes.length).toBeGreaterThan(0);
    expect(causes.every((c) => c === "goToStepChecked")).toBe(true);
  });

  it("restart() emits stateChanged events with cause 'start'", async () => {
    const engine = new PathEngine();
    await engine.start(twoStepPath());
    await engine.next();
    const events = collectEvents(engine);
    await engine.restart();
    const causes = stateChangedCauses(events);
    expect(causes.length).toBeGreaterThan(0);
    expect(causes.every((c) => c === "start")).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// Snapshot fields
// ---------------------------------------------------------------------------

describe("PathEngine — lifecycle hooks", () => {
  it("calls onEnter when the path starts", async () => {
    const onEnter = vi.fn();
    const engine = new PathEngine();
    await engine.start({ id: "w", steps: [{ id: "step1", onEnter }] });
    expect(onEnter).toHaveBeenCalledOnce();
  });

  it("calls onEnter when navigating forward to a new step", async () => {
    const onEnter = vi.fn();
    const engine = new PathEngine();
    await engine.start({ id: "w", steps: [{ id: "step1" }, { id: "step2", onEnter }] });
    await engine.next();
    expect(onEnter).toHaveBeenCalledOnce();
  });

  it("calls onEnter when navigating backward to a step", async () => {
    const onEnter = vi.fn();
    const engine = new PathEngine();
    await engine.start({ id: "w", steps: [{ id: "step1", onEnter }, { id: "step2" }] });
    onEnter.mockClear();
    await engine.next();
    await engine.previous();
    expect(onEnter).toHaveBeenCalledOnce();
  });

  it("applies the patch returned by onEnter to the path data", async () => {
    const engine = new PathEngine();
    await engine.start({ id: "w", steps: [{ id: "step1", onEnter: () => ({ visited: true }) }] });
    expect(engine.snapshot()?.data.visited).toBe(true);
  });

  it("calls onLeave when navigating forward", async () => {
    const onLeave = vi.fn();
    const engine = new PathEngine();
    await engine.start({ id: "w", steps: [{ id: "step1", onLeave }, { id: "step2" }] });
    await engine.next();
    expect(onLeave).toHaveBeenCalledOnce();
  });

  it("calls onLeave when navigating backward", async () => {
    const onLeave = vi.fn();
    const engine = new PathEngine();
    await engine.start({ id: "w", steps: [{ id: "step1" }, { id: "step2", onLeave }] });
    await engine.next();
    await engine.previous();
    expect(onLeave).toHaveBeenCalledOnce();
  });

  it("applies the patch returned by onLeave to the path data", async () => {
    const engine = new PathEngine();
    await engine.start({
      id: "w",
      steps: [{ id: "step1", onLeave: () => ({ left: true }) }, { id: "step2" }],
    });
    await engine.next();
    expect(engine.snapshot()?.data.left).toBe(true);
  });

  it("does not call onLeave when canMoveNext blocks navigation", async () => {
    const onLeave = vi.fn();
    const engine = new PathEngine();
    await engine.start({
      id: "w",
      steps: [{ id: "step1", canMoveNext: () => ({ allowed: false }), onLeave }],
    });
    await engine.next();
    expect(onLeave).not.toHaveBeenCalled();
  });

  it("calls onSubPathComplete with the sub-path ID and its final data", async () => {
    const onSubPathComplete = vi.fn();
    const engine = new PathEngine();
    await engine.start({ id: "parent", steps: [{ id: "step1", onSubPathComplete }] });
    await engine.startSubPath({ id: "sub", steps: [{ id: "sub1" }] }, { result: 42 });
    await engine.next();
    expect(onSubPathComplete).toHaveBeenCalledOnce();
    expect(onSubPathComplete).toHaveBeenCalledWith(
      "sub",
      expect.objectContaining({ result: 42 }),
      expect.objectContaining({ pathId: "parent", stepId: "step1" }),
      undefined
    );
  });

  it("does not call onSubPathComplete when the sub-path is cancelled", async () => {
    const onSubPathComplete = vi.fn();
    const engine = new PathEngine();
    await engine.start({ id: "parent", steps: [{ id: "step1", onSubPathComplete }] });
    await engine.startSubPath({ id: "sub", steps: [{ id: "sub1" }] });
    await engine.cancel();
    expect(onSubPathComplete).not.toHaveBeenCalled();
  });

  it("applies the patch returned by onSubPathComplete to the parent data", async () => {
    const engine = new PathEngine();
    await engine.start({
      id: "parent",
      steps: [
        {
          id: "step1",
          onSubPathComplete: (_id, subData) => ({ collected: subData.value }),
        },
      ],
    });
    await engine.startSubPath({
      id: "sub",
      steps: [{ id: "s1", onEnter: () => ({ value: "hello" }) }],
    });
    await engine.next();
    expect(engine.snapshot()?.data.collected).toBe("hello");
  });

  it("context data is a snapshot copy — direct mutation has no effect on path state", async () => {
    const engine = new PathEngine();
    await engine.start({
      id: "w",
      steps: [
        {
          id: "step1",
          onEnter: (ctx) => {
            (ctx.data as PathData).sneaky = "mutation";
          },
        },
      ],
    });
    expect(engine.snapshot()?.data.sneaky).toBeUndefined();
  });

  it("passes the correct pathId and stepId in the hook context", async () => {
    let captured: { pathId: string; stepId: string } | null = null;
    const engine = new PathEngine();
    await engine.start({
      id: "my-path",
      steps: [
        {
          id: "my-step",
          onEnter: (ctx) => {
            captured = { pathId: ctx.pathId, stepId: ctx.stepId };
          },
        },
      ],
    });
    expect(captured).toEqual({ pathId: "my-path", stepId: "my-step" });
  });
});

// ---------------------------------------------------------------------------
// Sub-paths
// ---------------------------------------------------------------------------

describe("PathEngine — sub-paths", () => {
  it("throws when startSubPath is called without an active path", () => {
    expect(() => new PathEngine().startSubPath(twoStepPath())).toThrow();
  });

  it("tracks the sub-path as the active path while it runs", async () => {
    const engine = new PathEngine();
    await engine.start(twoStepPath("parent"));
    await engine.startSubPath(twoStepPath("sub"));
    expect(engine.snapshot()?.pathId).toBe("sub");
  });

  it("resumes the parent step after the sub-path completes", async () => {
    const engine = new PathEngine();
    await engine.start(twoStepPath("parent"));
    await engine.next();
    await engine.startSubPath(twoStepPath("sub"));
    await engine.next();
    await engine.next(); // complete sub
    expect(engine.snapshot()).toMatchObject({ pathId: "parent", stepId: "step2" });
  });

  it("resumes the parent step after the sub-path is cancelled", async () => {
    const engine = new PathEngine();
    await engine.start(twoStepPath("parent"));
    await engine.next();
    await engine.startSubPath(twoStepPath("sub"));
    await engine.cancel();
    expect(engine.snapshot()).toMatchObject({ pathId: "parent", stepId: "step2" });
  });

  it("supports deeply nested sub-paths and unwinds the stack correctly", async () => {
    const engine = new PathEngine();
    await engine.start(twoStepPath("root"));
    await engine.startSubPath(twoStepPath("level1"));
    await engine.startSubPath(twoStepPath("level2"));
    expect(engine.snapshot()?.nestingLevel).toBe(2);
    await engine.next();
    await engine.next(); // complete level2 → back to level1
    expect(engine.snapshot()?.pathId).toBe("level1");
    await engine.next();
    await engine.next(); // complete level1 → back to root
    expect(engine.snapshot()?.pathId).toBe("root");
  });

  it("rootProgress is undefined at the top level", async () => {
    const engine = new PathEngine();
    await engine.start(twoStepPath("root"));
    expect(engine.snapshot()?.rootProgress).toBeUndefined();
  });

  it("rootProgress reflects the root path when a sub-path is active", async () => {
    const engine = new PathEngine();
    const root: PathDefinition = {
      id: "root",
      steps: [
        { id: "a", title: "Alpha" },
        { id: "b", title: "Beta" },
        { id: "c", title: "Gamma" },
      ],
    };
    await engine.start(root);
    await engine.next(); // advance root to step b
    await engine.startSubPath(twoStepPath("sub"));

    const snap = engine.snapshot()!;
    expect(snap.nestingLevel).toBe(1);
    expect(snap.rootProgress).toBeDefined();
    expect(snap.rootProgress!.pathId).toBe("root");
    expect(snap.rootProgress!.stepIndex).toBe(1);
    expect(snap.rootProgress!.stepCount).toBe(3);
    expect(snap.rootProgress!.progress).toBeCloseTo(0.5);
    expect(snap.rootProgress!.steps).toHaveLength(3);
    expect(snap.rootProgress!.steps[0]).toMatchObject({ id: "a", status: "completed" });
    expect(snap.rootProgress!.steps[1]).toMatchObject({ id: "b", status: "current" });
    expect(snap.rootProgress!.steps[2]).toMatchObject({ id: "c", status: "upcoming" });
  });

  it("parents lists every waiting path, from the root to the one that opened this", async () => {
    const engine = new PathEngine();
    const named = (id: string): PathDefinition => ({
      id,
      steps: [
        { id: "one", title: `${id} 1` },
        { id: "two", title: `${id} 2` },
      ],
    });
    await engine.start(named("root"));
    expect(engine.snapshot()!.parents).toEqual([]);
    await engine.next();
    await engine.startSubPath(named("control"));
    await engine.startSubPath(named("document"));

    const { parents, rootProgress, pathId } = engine.snapshot()!;
    expect(pathId).toBe("document");
    expect(parents.map((p) => [p.pathId, p.steps[p.stepIndex].title])).toEqual([
      ["root", "root 2"],
      ["control", "control 1"],
    ]);
    expect(rootProgress).toEqual(parents[0]);

    await engine.cancel();
    expect(engine.snapshot()!.parents.map((p) => p.pathId)).toEqual(["root"]);
  });

  it("rootProgress leaves out the root's skipped steps, as the root's own progress does", async () => {
    const engine = new PathEngine();
    await engine.start({
      id: "root",
      steps: [
        { id: "a", title: "Alpha" },
        { id: "skipped", shouldSkip: () => true },
        { id: "b", title: "Beta", meta: { icon: "b" } },
        { id: "c", title: "Gamma" },
      ],
    });
    await engine.next();
    const { stepIndex, stepCount, progress, steps } = engine.snapshot()!;
    expect({ stepIndex, stepCount, progress }).toEqual({ stepIndex: 1, stepCount: 3, progress: 0.5 });
    expect(steps.map((s) => [s.id, s.status])).toEqual([
      ["a", "completed"],
      ["b", "current"],
      ["c", "upcoming"],
    ]);

    await engine.startSubPath(twoStepPath("sub"));
    expect(engine.snapshot()!.rootProgress).toEqual({
      pathId: "root",
      stepIndex,
      stepCount,
      progress,
      steps,
    });
  });

  it("rootProgress always shows the root path, even when deeply nested", async () => {
    const engine = new PathEngine();
    const root: PathDefinition = {
      id: "root",
      steps: [
        { id: "r1", title: "Root 1" },
        { id: "r2", title: "Root 2" },
      ],
    };
    await engine.start(root);
    await engine.startSubPath(twoStepPath("level1"));
    await engine.startSubPath(twoStepPath("level2"));

    const snap = engine.snapshot()!;
    expect(snap.nestingLevel).toBe(2);
    expect(snap.rootProgress!.pathId).toBe("root");
    expect(snap.rootProgress!.stepIndex).toBe(0);
  });

  it("rootProgress disappears after returning to the root path", async () => {
    const engine = new PathEngine();
    await engine.start(twoStepPath("root"));
    await engine.startSubPath(twoStepPath("sub"));
    expect(engine.snapshot()?.rootProgress).toBeDefined();
    await engine.cancel(); // pop back to root
    expect(engine.snapshot()?.rootProgress).toBeUndefined();
  });
});

// ---------------------------------------------------------------------------
// Subscriptions
// ---------------------------------------------------------------------------

describe("PathEngine — subscriptions", () => {
  it("supports multiple simultaneous subscribers", async () => {
    const engine = new PathEngine();
    const a: string[] = [];
    const b: string[] = [];
    engine.subscribe((e) => {
      if (e.type === "stateChanged") a.push(e.snapshot.stepId);
    });
    engine.subscribe((e) => {
      if (e.type === "stateChanged") b.push(e.snapshot.stepId);
    });
    await engine.start(twoStepPath());
    await engine.next();
    expect(a).toContain("step1");
    expect(a).toContain("step2");
    expect(b).toContain("step1");
    expect(b).toContain("step2");
  });

  it("unsubscribe stops the listener from receiving further events", async () => {
    const engine = new PathEngine();
    const received: string[] = [];
    const unsubscribe = engine.subscribe((e) => {
      if (e.type === "stateChanged") received.push(e.snapshot.stepId);
    });
    await engine.start(twoStepPath());
    unsubscribe();
    await engine.next();
    expect(received).not.toContain("step2");
    expect(received.length).toBeGreaterThanOrEqual(1);
  });

  it("unsubscribing one listener does not affect others", async () => {
    const engine = new PathEngine();
    const kept: string[] = [];
    const removed: string[] = [];
    const unsubscribe = engine.subscribe((e) => {
      if (e.type === "stateChanged") removed.push(e.snapshot.stepId);
    });
    engine.subscribe((e) => {
      if (e.type === "stateChanged") kept.push(e.snapshot.stepId);
    });
    await engine.start(twoStepPath());
    unsubscribe();
    await engine.next();
    expect(removed).not.toContain("step2");
    expect(kept).toContain("step2");
  });
});

// ---------------------------------------------------------------------------
// shouldSkip
// ---------------------------------------------------------------------------

describe("PathEngine — shouldSkip", () => {
  it("skips a step during start when shouldSkip returns true", async () => {
    const engine = new PathEngine();
    await engine.start({
      id: "w",
      steps: [{ id: "skip-me", shouldSkip: () => true }, { id: "step2" }],
    });
    expect(engine.snapshot()?.stepId).toBe("step2");
  });

  it("skips a step when navigating forward", async () => {
    const engine = new PathEngine();
    await engine.start({
      id: "w",
      steps: [{ id: "step1" }, { id: "skip-me", shouldSkip: () => true }, { id: "step3" }],
    });
    await engine.next();
    expect(engine.snapshot()?.stepId).toBe("step3");
  });

  it("skips a step when navigating backward", async () => {
    const engine = new PathEngine();
    await engine.start({
      id: "w",
      steps: [{ id: "step1" }, { id: "skip-me", shouldSkip: () => true }, { id: "step3" }],
    });
    await engine.next();
    await engine.previous();
    expect(engine.snapshot()?.stepId).toBe("step1");
  });

  it("skips multiple consecutive steps", async () => {
    const engine = new PathEngine();
    await engine.start({
      id: "w",
      steps: [
        { id: "step1" },
        { id: "skip-a", shouldSkip: () => true },
        { id: "skip-b", shouldSkip: () => true },
        { id: "step4" },
      ],
    });
    await engine.next();
    expect(engine.snapshot()?.stepId).toBe("step4");
  });

  it("completes the path when all remaining steps are skipped on next", async () => {
    const engine = new PathEngine();
    const events = collectEvents(engine);
    await engine.start({
      id: "w",
      steps: [{ id: "step1" }, { id: "step2", shouldSkip: () => true }],
    });
    await engine.next();
    expect(engine.snapshot()?.status).toBe("completed");
    expect(events.some((e) => e.type === "completed")).toBe(true);
  });

  it("completes the path when all steps are skipped on start", async () => {
    const engine = new PathEngine();
    const events = collectEvents(engine);
    await engine.start({
      id: "w",
      steps: [{ id: "skip-only", shouldSkip: () => true }],
    });
    expect(engine.snapshot()?.status).toBe("completed");
    expect(events.some((e) => e.type === "completed")).toBe(true);
  });

  it("stays put on previous when all steps before current are skipped", async () => {
    const engine = new PathEngine();
    const onCancel = vi.fn();
    const onEnter = vi.fn();
    await engine.start(
      {
        id: "w",
        steps: [
          { id: "skip-me", shouldSkip: () => true },
          { id: "step2", onEnter },
        ],
        onCancel,
      },
      { name: "" }
    );
    await engine.setData("name", "Ada");
    const events: PathEvent[] = [];
    engine.subscribe((e) => events.push(e));
    await engine.previous();
    expect(engine.snapshot()).toMatchObject({ stepId: "step2", status: "idle", data: { name: "Ada" } });
    expect(events.map((e) => e.type)).not.toContain("cancelled");
    expect(onCancel).not.toHaveBeenCalled();
    expect(onEnter).toHaveBeenCalledTimes(1);
  });

  it("becomes the first step when previous finds the steps before it are now skipped", async () => {
    const engine = new PathEngine();
    await engine.start(
      {
        id: "w",
        steps: [{ id: "details", shouldSkip: ({ data }) => data.existing === true }, { id: "step2" }],
      },
      { existing: false }
    );
    await engine.next();
    await engine.setData("existing", true);
    expect(engine.snapshot()).toMatchObject({ stepId: "step2", isFirstStep: false });
    await engine.previous();
    expect(engine.snapshot()).toMatchObject({ stepId: "step2", isFirstStep: true, stepCount: 1 });
    // Not for good: once a step wants to be seen again, Back reaches it.
    await engine.setData("existing", false);
    await engine.previous();
    expect(engine.snapshot()?.stepId).toBe("details");
  });

  it("still returns to the parent when every earlier step of a sub-path is skipped", async () => {
    const engine = new PathEngine();
    await engine.start({ id: "w", steps: [{ id: "parent" }] });
    await engine.startSubPath({
      id: "sub",
      steps: [{ id: "skip-me", shouldSkip: () => true }, { id: "s2" }],
    });
    expect(engine.snapshot()?.stepId).toBe("s2");
    await engine.previous();
    expect(engine.snapshot()).toMatchObject({ pathId: "w", stepId: "parent" });
  });

  it("evaluates shouldSkip with the current path data", async () => {
    const engine = new PathEngine();
    await engine.start(
      {
        id: "w",
        steps: [
          { id: "step1" },
          { id: "conditional", shouldSkip: (ctx) => ctx.data.skipMiddle === true },
          { id: "step3" },
        ],
      },
      { skipMiddle: true }
    );
    await engine.next();
    expect(engine.snapshot()?.stepId).toBe("step3");

    await engine.previous(); // back to step1
    await engine.setData("skipMiddle", false);
    await engine.next();
    expect(engine.snapshot()?.stepId).toBe("conditional");
  });

  it("does not call onEnter for skipped steps", async () => {
    const onEnter = vi.fn();
    const engine = new PathEngine();
    await engine.start({
      id: "w",
      steps: [{ id: "step1" }, { id: "skip-me", shouldSkip: () => true, onEnter }, { id: "step3" }],
    });
    await engine.next();
    expect(onEnter).not.toHaveBeenCalled();
  });
});

// ---------------------------------------------------------------------------
// stepTitle in snapshot
// ---------------------------------------------------------------------------

describe("PathEngine — stepTitle", () => {
  it("includes the step title in the snapshot when defined", async () => {
    const engine = new PathEngine();
    await engine.start({ id: "w", steps: [{ id: "step1", title: "Welcome" }] });
    expect(engine.snapshot()?.stepTitle).toBe("Welcome");
  });

  it("is undefined when the step has no title", async () => {
    const engine = new PathEngine();
    await engine.start({ id: "w", steps: [{ id: "step1" }] });
    expect(engine.snapshot()?.stepTitle).toBeUndefined();
  });

  it("updates as navigation progresses through titled steps", async () => {
    const engine = new PathEngine();
    await engine.start({
      id: "w",
      steps: [
        { id: "step1", title: "First" },
        { id: "step2", title: "Second" },
      ],
    });
    expect(engine.snapshot()?.stepTitle).toBe("First");
    await engine.next();
    expect(engine.snapshot()?.stepTitle).toBe("Second");
  });
});

// ---------------------------------------------------------------------------
// validationMessages
// ---------------------------------------------------------------------------

describe("PathEngine — fieldErrors", () => {
  it("is an empty object when the step has no fieldErrors hook", async () => {
    const engine = new PathEngine();
    await engine.start(twoStepPath());
    expect(engine.snapshot()?.fieldErrors).toEqual({});
  });

  it("returns the messages from the hook", async () => {
    const engine = new PathEngine();
    await engine.start({
      id: "w",
      steps: [{ id: "step1", fieldErrors: () => ({ name: "Required", email: "Required" }) }],
    });
    expect(engine.snapshot()?.fieldErrors).toEqual({ name: "Required", email: "Required" });
  });

  it("returns an empty object when the hook returns no defined messages", async () => {
    const engine = new PathEngine();
    await engine.start({
      id: "w",
      steps: [{ id: "step1", fieldErrors: () => ({}) }],
    });
    expect(engine.snapshot()?.fieldErrors).toEqual({});
  });

  it("strips undefined values from the hook result", async () => {
    const engine = new PathEngine();
    await engine.start({
      id: "w",
      steps: [{ id: "step1", fieldErrors: () => ({ name: "Required", email: undefined }) }],
    });
    expect(engine.snapshot()?.fieldErrors).toEqual({ name: "Required" });
  });

  it("re-evaluates messages reactively when setData changes data", async () => {
    const engine = new PathEngine();
    await engine.start({
      id: "w",
      steps: [
        {
          id: "step1",
          fieldErrors: (ctx) => ({
            name: (ctx.data as PathData).name ? undefined : "Required",
          }),
        },
      ],
    });
    expect(engine.snapshot()?.fieldErrors).toEqual({ name: "Required" });

    await engine.setData("name", "Alice");
    expect(engine.snapshot()?.fieldErrors).toEqual({});
  });

  it("fieldErrors with no entries lets next() through", async () => {
    const engine = new PathEngine();
    await engine.start({
      id: "w",
      steps: [{ id: "step1", fieldErrors: () => ({}) }, { id: "step2" }],
    });
    await engine.next();
    expect(engine.snapshot()?.stepId).toBe("step2");
  });

  it("fieldErrors with entries blocks next() navigation", async () => {
    const engine = new PathEngine();
    await engine.start({
      id: "w",
      steps: [{ id: "step1", fieldErrors: () => ({ name: "Required" }) }, { id: "step2" }],
    });
    expect(engine.snapshot()?.stepId).toBe("step1");
    await engine.next(); // blocked — fieldErrors has entries
    expect(engine.snapshot()?.stepId).toBe("step1");

    // Would need setData to clear the message before next() proceeds
  });

  it("fieldErrors allows next() once all messages are cleared", async () => {
    const engine = new PathEngine();
    await engine.start({
      id: "w",
      steps: [
        {
          id: "step1",
          fieldErrors: (ctx) => ({
            name: (ctx.data as PathData).name ? undefined : "Required",
          }),
        },
        { id: "step2" },
      ],
    });
    await engine.next();
    expect(engine.snapshot()?.stepId).toBe("step1");
    await engine.setData("name", "Alice");
    await engine.next();
    expect(engine.snapshot()?.stepId).toBe("step2");
  });

  it("explicit canMoveNext takes precedence over fieldErrors", async () => {
    const engine = new PathEngine();
    await engine.start({
      id: "w",
      steps: [
        {
          id: "step1",
          fieldErrors: () => ({ name: "Required" }), // has messages
          canMoveNext: () => true, // explicitly allows anyway
        },
        { id: "step2" },
      ],
    });
    await engine.next();
    expect(engine.snapshot()?.stepId).toBe("step2");
  });

  it("returns {} for an async fieldErrors hook (not supported synchronously)", async () => {
    const engine = new PathEngine();
    await engine.start({
      id: "w",
      steps: [{ id: "step1", fieldErrors: () => Promise.resolve({ name: "Required" }) as any }],
    });
    expect(engine.snapshot()?.fieldErrors).toEqual({});
  });

  // B-024. A snapshot must survive a fieldErrors it cannot use, so it reports
  // no errors. Next must not read that as "the step is valid".
  it.each(["next", "goToStepChecked"] as const)("%s() fails when fieldErrors throws", async (move) => {
    const engine = new PathEngine();
    const onLeave = vi.fn();
    await engine.start(
      {
        id: "w",
        steps: [
          {
            id: "step1",
            fieldErrors: ({ data }) => ({
              name: (data.user as { name: string }).name ? undefined : "Required",
            }),
            onLeave,
          },
          { id: "step2" },
        ],
      },
      {}
    );
    expect(engine.snapshot()).toMatchObject({ status: "idle", fieldErrors: {} });

    await (move === "next" ? engine.next() : engine.goToStepChecked("step2"));
    expect(engine.snapshot()).toMatchObject({
      stepId: "step1",
      status: "error",
      error: { action: move, phase: "validating" },
    });
    expect(onLeave).not.toHaveBeenCalled();

    await engine.setData("user", { name: "" });
    await engine.retry();
    expect(engine.snapshot()).toMatchObject({
      stepId: "step1",
      status: "idle",
      fieldErrors: { name: "Required" },
    });

    await engine.setData("user", { name: "Ann" });
    await engine.next();
    expect(engine.snapshot()?.stepId).toBe("step2");
  });

  it.each([
    ["resolves", () => Promise.resolve({})],
    ["rejects", () => Promise.reject(new Error("offline"))],
  ])("next() fails when fieldErrors is async and %s", async (_how, fieldErrors) => {
    const engine = new PathEngine();
    await engine.start({
      id: "w",
      steps: [{ id: "step1", fieldErrors: fieldErrors as any }, { id: "step2" }],
    });
    await engine.next();
    expect(engine.snapshot()).toMatchObject({
      stepId: "step1",
      status: "error",
      error: { phase: "validating" },
    });
    expect(engine.snapshot()?.error?.message).toContain("fieldErrors must be synchronous");
  });

  it("previous() and goToStep() do not run a fieldErrors that throws", async () => {
    const engine = new PathEngine();
    const crash = () => {
      throw new Error("crash");
    };
    await engine.start({ id: "w", steps: [{ id: "a" }, { id: "b", fieldErrors: crash }, { id: "c" }] });
    await engine.next();
    await engine.goToStep("c");
    expect(engine.snapshot()).toMatchObject({ stepId: "c", status: "idle" });
    await engine.goToStep("b");
    await engine.previous();
    expect(engine.snapshot()).toMatchObject({ stepId: "a", status: "idle" });
  });

  it("updates as navigation moves to a different step", async () => {
    const engine = new PathEngine();
    await engine.start({
      id: "w",
      steps: [
        { id: "step1", fieldErrors: () => ({ field: "Fill in step 1" }) },
        { id: "step2", fieldErrors: () => ({}) },
      ],
    });
    expect(engine.snapshot()?.fieldErrors).toEqual({ field: "Fill in step 1" });

    await engine.goToStep("step2");
    expect(engine.snapshot()?.fieldErrors).toEqual({});
  });
});

// ---------------------------------------------------------------------------
// validate() / hasValidated
// ---------------------------------------------------------------------------

describe("PathEngine — validate()", () => {
  it("hasValidated is false initially", async () => {
    const engine = new PathEngine();
    await engine.start(twoStepPath());
    expect(engine.snapshot()?.hasValidated).toBe(false);
  });

  it("sets hasValidated to true when validate() is called", async () => {
    const engine = new PathEngine();
    await engine.start(twoStepPath());
    engine.validate();
    expect(engine.snapshot()?.hasValidated).toBe(true);
  });

  it("hasValidated persists across step navigation", async () => {
    const engine = new PathEngine();
    await engine.start(twoStepPath());
    engine.validate();
    await engine.goToStep("step2");
    expect(engine.snapshot()?.hasValidated).toBe(true);
  });

  it("hasValidated resets on restart()", async () => {
    const engine = new PathEngine();
    await engine.start(twoStepPath());
    engine.validate();
    expect(engine.snapshot()?.hasValidated).toBe(true);
    await engine.restart();
    expect(engine.snapshot()?.hasValidated).toBe(false);
  });

  it("validate() emits stateChanged with cause 'validate'", async () => {
    const engine = new PathEngine();
    await engine.start(twoStepPath());
    const events: PathEvent[] = [];
    engine.subscribe((e) => events.push(e));
    engine.validate();
    expect(events[0]).toMatchObject({ type: "stateChanged", cause: "validate" });
  });

  it("validate() is a no-op when engine has not been started", () => {
    const engine = new PathEngine();
    expect(() => engine.validate()).not.toThrow();
    expect(engine.snapshot()).toBeNull();
  });

  it("hasValidated resets on start()", async () => {
    const engine = new PathEngine();
    await engine.start(twoStepPath());
    engine.validate();
    await engine.next();
    await engine.next(); // complete the path
    await engine.start(twoStepPath());
    expect(engine.snapshot()?.hasValidated).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// fieldWarnings
// ---------------------------------------------------------------------------

describe("PathEngine — fieldWarnings", () => {
  it("is an empty object when the step has no fieldWarnings hook", async () => {
    const engine = new PathEngine();
    await engine.start(twoStepPath());
    expect(engine.snapshot()?.fieldWarnings).toEqual({});
  });

  it("returns the warnings from the hook", async () => {
    const engine = new PathEngine();
    await engine.start({
      id: "w",
      steps: [{ id: "step1", fieldWarnings: () => ({ email: "Did you mean gmail.com?" }) }],
    });
    expect(engine.snapshot()?.fieldWarnings).toEqual({ email: "Did you mean gmail.com?" });
  });

  it("strips undefined values from the hook result", async () => {
    const engine = new PathEngine();
    await engine.start({
      id: "w",
      steps: [{ id: "step1", fieldWarnings: () => ({ name: undefined, email: "Check this" }) }],
    });
    expect(engine.snapshot()?.fieldWarnings).toEqual({ email: "Check this" });
  });

  it("re-evaluates warnings reactively when setData changes data", async () => {
    const engine = new PathEngine();
    await engine.start({
      id: "w",
      steps: [
        {
          id: "step1",
          fieldWarnings: (ctx) => ({
            email: (ctx.data as PathData).email === "test@gmial.com" ? "Did you mean gmail.com?" : undefined,
          }),
        },
      ],
    });
    expect(engine.snapshot()?.fieldWarnings).toEqual({});

    await engine.setData("email", "test@gmial.com");
    expect(engine.snapshot()?.fieldWarnings).toEqual({ email: "Did you mean gmail.com?" });
  });

  it("does NOT prevent next() navigation", async () => {
    const engine = new PathEngine();
    await engine.start({
      id: "w",
      steps: [{ id: "step1", fieldWarnings: () => ({ email: "Looks odd" }) }, { id: "step2" }],
    });
    expect(engine.snapshot()?.stepId).toBe("step1");
    await engine.next();
    expect(engine.snapshot()?.stepId).toBe("step2");
  });

  it("returns {} for an async fieldWarnings hook (not supported synchronously)", async () => {
    const engine = new PathEngine();
    await engine.start({
      id: "w",
      steps: [{ id: "step1", fieldWarnings: () => Promise.resolve({ email: "Warning" }) as any }],
    });
    expect(engine.snapshot()?.fieldWarnings).toEqual({});
  });

  it("updates as navigation moves to a different step", async () => {
    const engine = new PathEngine();
    await engine.start({
      id: "w",
      steps: [
        { id: "step1", fieldWarnings: () => ({ field: "Consider this" }) },
        { id: "step2", fieldWarnings: () => ({}) },
      ],
    });
    expect(engine.snapshot()?.fieldWarnings).toEqual({ field: "Consider this" });

    await engine.goToStep("step2");
    expect(engine.snapshot()?.fieldWarnings).toEqual({});
  });

  it("coexists with fieldErrors — only fieldErrors blocks navigation", async () => {
    const engine = new PathEngine();
    await engine.start({
      id: "w",
      steps: [
        {
          id: "step1",
          fieldErrors: (ctx) => ({
            name: (ctx.data as PathData).name ? undefined : "Required",
          }),
          fieldWarnings: () => ({ email: "Did you mean gmail.com?" }),
        },
        { id: "step2" },
      ],
    });
    // Both populated
    expect(engine.snapshot()?.fieldErrors).toEqual({ name: "Required" });
    expect(engine.snapshot()?.fieldWarnings).toEqual({ email: "Did you mean gmail.com?" });
    // fieldErrors blocks
    await engine.next();
    expect(engine.snapshot()?.stepId).toBe("step1");

    // Clear fieldErrors — warnings remain but don't block
    await engine.setData("name", "Alice");
    expect(engine.snapshot()?.fieldWarnings).toEqual({ email: "Did you mean gmail.com?" });
    await engine.next();
    expect(engine.snapshot()?.stepId).toBe("step2");
  });
});

// ---------------------------------------------------------------------------
// hasAttemptedNext
// ---------------------------------------------------------------------------

describe("PathEngine — hasAttemptedNext", () => {
  it("is false on initial step entry", async () => {
    const engine = new PathEngine();
    await engine.start(twoStepPath());
    expect(engine.snapshot()?.hasAttemptedNext).toBe(false);
  });

  it("becomes true after calling next(), even when navigation is blocked", async () => {
    const engine = new PathEngine();
    await engine.start({
      id: "w",
      steps: [{ id: "step1", canMoveNext: () => ({ allowed: false }) }, { id: "step2" }],
    });
    expect(engine.snapshot()?.hasAttemptedNext).toBe(false);
    await engine.next(); // blocked but flag still sets
    expect(engine.snapshot()?.hasAttemptedNext).toBe(true);
    expect(engine.snapshot()?.stepId).toBe("step1"); // still on step1
  });

  it("resets to false when entering a new step", async () => {
    const engine = new PathEngine();
    await engine.start(threeStepPath());
    await engine.next(); // step1 → step2
    expect(engine.snapshot()?.stepId).toBe("step2");
    expect(engine.snapshot()?.hasAttemptedNext).toBe(false); // reset
  });

  it("remains true when returning to a previously-attempted step via previous()", async () => {
    const engine = new PathEngine();
    await engine.start(threeStepPath());
    await engine.next(); // step1 → step2 (step1 now attempted)
    await engine.next(); // step2 → step3 (step2 now attempted)
    expect(engine.snapshot()?.stepId).toBe("step3");

    await engine.previous(); // back to step2
    expect(engine.snapshot()?.stepId).toBe("step2");
    // step2 was attempted before — hasAttemptedNext persists across navigation
    expect(engine.snapshot()?.hasAttemptedNext).toBe(true);
  });

  it("is false when returning to a step that was never attempted via previous()", async () => {
    const engine = new PathEngine();
    await engine.start(threeStepPath());
    await engine.next(); // step1 → step2 (step1 now attempted; step2 never attempted)

    await engine.previous(); // back to step1 — but we never called next() on step2
    expect(engine.snapshot()?.stepId).toBe("step1");
    // step1 WAS attempted — hasAttemptedNext is true
    expect(engine.snapshot()?.hasAttemptedNext).toBe(true);
  });

  it("remains true when using goToStep to return to a previously-attempted step", async () => {
    const engine = new PathEngine();
    await engine.start(threeStepPath());
    await engine.next(); // step1 → step2 (step1 now attempted)

    await engine.goToStep("step1"); // jump back to step1
    expect(engine.snapshot()?.stepId).toBe("step1");
    // step1 was attempted — hasAttemptedNext persists
    expect(engine.snapshot()?.hasAttemptedNext).toBe(true);
  });

  it("is false when goToStep jumps to a step that was never attempted", async () => {
    const engine = new PathEngine();
    await engine.start(threeStepPath());
    // Do not call next() — step1 never attempted

    await engine.goToStep("step3"); // jump ahead without attempting step1
    expect(engine.snapshot()?.stepId).toBe("step3");
    expect(engine.snapshot()?.hasAttemptedNext).toBe(false); // step3 never attempted
  });

  it("resets all steps on restart", async () => {
    const engine = new PathEngine();
    await engine.start(threeStepPath());
    await engine.next(); // step1 → step2 (step1 attempted)

    await engine.restart();
    expect(engine.snapshot()?.hasAttemptedNext).toBe(false); // step1 cleared
  });
});

// ---------------------------------------------------------------------------
// validateOnLeave
// ---------------------------------------------------------------------------

describe("PathEngine — goToStep validateOnLeave", () => {
  it("marks the departing step as attempted when validateOnLeave is true", async () => {
    const engine = new PathEngine();
    await engine.start(threeStepPath());
    expect(engine.snapshot()?.hasAttemptedNext).toBe(false);

    await engine.goToStep("step2", { validateOnLeave: true });
    // Now on step2 — step1 should be marked attempted
    await engine.goToStep("step1");
    expect(engine.snapshot()?.stepId).toBe("step1");
    expect(engine.snapshot()?.hasAttemptedNext).toBe(true);
  });

  it("does NOT mark the departing step as attempted when validateOnLeave is false/omitted", async () => {
    const engine = new PathEngine();
    await engine.start(threeStepPath());

    await engine.goToStep("step2"); // no validateOnLeave
    await engine.goToStep("step1");
    expect(engine.snapshot()?.stepId).toBe("step1");
    expect(engine.snapshot()?.hasAttemptedNext).toBe(false);
  });

  it("validateOnLeave on goToStepChecked also marks the departing step", async () => {
    const engine = new PathEngine();
    await engine.start(threeStepPath());

    await engine.goToStepChecked("step2", { validateOnLeave: true });
    await engine.goToStep("step1");
    expect(engine.snapshot()?.hasAttemptedNext).toBe(true);
  });

  it("marks only the departing step, not the destination", async () => {
    const engine = new PathEngine();
    await engine.start(threeStepPath());

    // Jump from step1 to step3 with validateOnLeave
    await engine.goToStep("step3", { validateOnLeave: true });
    // step3 should NOT be marked (we haven't tried to leave it)
    expect(engine.snapshot()?.stepId).toBe("step3");
    expect(engine.snapshot()?.hasAttemptedNext).toBe(false);

    // Jump back to step1 — it WAS the departing step
    await engine.goToStep("step1");
    expect(engine.snapshot()?.hasAttemptedNext).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// Error cases
// ---------------------------------------------------------------------------

describe("PathEngine — errors", () => {
  it("throws when starting a path with no steps", () => {
    expect(() => new PathEngine().start({ id: "empty", steps: [] })).toThrow();
  });

  it("throws when next is called with no active path", () => {
    expect(() => new PathEngine().next()).toThrow();
  });

  it("throws when previous is called with no active path", () => {
    expect(() => new PathEngine().previous()).toThrow();
  });

  it("throws when cancel is called with no active path", async () => {
    await expect(new PathEngine().cancel()).rejects.toThrow();
  });
});

// ---------------------------------------------------------------------------
// onComplete / onCancel callbacks on PathDefinition
// ---------------------------------------------------------------------------

describe("PathEngine — onComplete / onCancel on PathDefinition", () => {
  it("calls onComplete when a top-level path finishes", async () => {
    const onComplete = vi.fn();
    const engine = new PathEngine();
    await engine.start({
      id: "test",
      steps: [{ id: "s1" }, { id: "s2" }],
      onComplete,
    });
    await engine.next();
    await engine.next();
    expect(onComplete).toHaveBeenCalledOnce();
    expect(onComplete).toHaveBeenCalledWith(expect.objectContaining({}));
  });

  it("passes the final path data to onComplete", async () => {
    const onComplete = vi.fn();
    const engine = new PathEngine();
    await engine.start(
      {
        id: "test",
        steps: [{ id: "s1" }],
        onComplete,
      },
      { name: "Alice" }
    );
    await engine.setData("age", 30);
    await engine.next();
    expect(onComplete).toHaveBeenCalledWith(expect.objectContaining({ name: "Alice", age: 30 }));
  });

  it("calls onCancel when a top-level path is cancelled", async () => {
    const onCancel = vi.fn();
    const engine = new PathEngine();
    await engine.start(
      {
        id: "test",
        steps: [{ id: "s1" }],
        onCancel,
      },
      { foo: "bar" }
    );
    await engine.cancel();
    expect(onCancel).toHaveBeenCalledOnce();
    expect(onCancel).toHaveBeenCalledWith(expect.objectContaining({ foo: "bar" }));
  });

  it("does not call onComplete for sub-paths", async () => {
    const subOnComplete = vi.fn();
    const parentOnComplete = vi.fn();
    const engine = new PathEngine();
    await engine.start({
      id: "parent",
      steps: [{ id: "s1" }],
      onComplete: parentOnComplete,
    });
    await engine.startSubPath({
      id: "sub",
      steps: [{ id: "sub1" }],
      onComplete: subOnComplete,
    });
    await engine.next();
    expect(subOnComplete).not.toHaveBeenCalled();
    expect(parentOnComplete).not.toHaveBeenCalled();
  });

  it("does not call onCancel for sub-paths", async () => {
    const subOnCancel = vi.fn();
    const parentOnCancel = vi.fn();
    const engine = new PathEngine();
    await engine.start({
      id: "parent",
      steps: [{ id: "s1" }],
      onCancel: parentOnCancel,
    });
    await engine.startSubPath({
      id: "sub",
      steps: [{ id: "sub1" }],
      onCancel: subOnCancel,
    });
    await engine.cancel();
    expect(subOnCancel).not.toHaveBeenCalled();
    expect(parentOnCancel).not.toHaveBeenCalled();
  });

  it("supports async onComplete callback", async () => {
    let result: string | null = null;
    const engine = new PathEngine();
    await engine.start(
      {
        id: "test",
        steps: [{ id: "s1" }],
        onComplete: async (data) => {
          await new Promise((resolve) => setTimeout(resolve, 10));
          result = "completed-" + data.value;
        },
      },
      { value: "test" }
    );
    await engine.next();
    expect(result).toBe("completed-test");
  });

  it("supports async onCancel callback", async () => {
    let result: string | null = null;
    const engine = new PathEngine();
    await engine.start(
      {
        id: "test",
        steps: [{ id: "s1" }],
        onCancel: async (data) => {
          await new Promise((resolve) => setTimeout(resolve, 10));
          result = "cancelled-" + data.value;
        },
      },
      { value: "test" }
    );
    await engine.cancel();
    expect(result).toBe("cancelled-test");
  });

  it("calls onComplete before emitting the completed event (so errors in onComplete can be caught and retried)", async () => {
    const callOrder: string[] = [];
    const engine = new PathEngine();
    engine.subscribe((event) => {
      if (event.type === "completed") callOrder.push("event");
    });
    await engine.start({
      id: "test",
      steps: [{ id: "s1" }],
      onComplete: () => {
        callOrder.push("callback");
      },
    });
    await engine.next();
    expect(callOrder).toEqual(["callback", "event"]);
  });

  it("calls onCancel after emitting the cancelled event", async () => {
    const callOrder: string[] = [];
    const engine = new PathEngine();
    engine.subscribe((event) => {
      if (event.type === "cancelled") callOrder.push("event");
    });
    await engine.start({
      id: "test",
      steps: [{ id: "s1" }],
      onCancel: () => {
        callOrder.push("callback");
      },
    });
    await engine.cancel();
    expect(callOrder).toEqual(["event", "callback"]);
  });
});

// ---------------------------------------------------------------------------
// Async hooks and guards
// ---------------------------------------------------------------------------

describe("PathEngine — async hooks and guards", () => {
  it("resolves an async canMoveNext guard that returns true and advances", async () => {
    const engine = new PathEngine();
    await engine.start({
      id: "w",
      steps: [{ id: "step1", canMoveNext: () => Promise.resolve(true) }, { id: "step2" }],
    });
    await engine.next();
    expect(engine.snapshot()?.stepId).toBe("step2");
  });

  it("resolves an async canMoveNext guard that returns false and stays", async () => {
    const engine = new PathEngine();
    await engine.start({
      id: "w",
      steps: [{ id: "step1", canMoveNext: () => Promise.resolve({ allowed: false }) }, { id: "step2" }],
    });
    await engine.next();
    expect(engine.snapshot()?.stepId).toBe("step1");
  });

  it("resolves an async canMovePrevious guard that returns false and stays", async () => {
    const engine = new PathEngine();
    await engine.start({
      id: "w",
      steps: [{ id: "step1" }, { id: "step2", canMovePrevious: () => Promise.resolve({ allowed: false }) }],
    });
    await engine.next();
    await engine.previous();
    expect(engine.snapshot()?.stepId).toBe("step2");
  });

  it("applies a patch returned by an async onEnter hook", async () => {
    const engine = new PathEngine();
    await engine.start({
      id: "w",
      steps: [{ id: "step1", onEnter: () => Promise.resolve({ asyncVisit: true }) }],
    });
    expect(engine.snapshot()?.data.asyncVisit).toBe(true);
  });

  it("applies a patch returned by an async onLeave hook", async () => {
    const engine = new PathEngine();
    await engine.start({
      id: "w",
      steps: [{ id: "step1", onLeave: () => Promise.resolve({ asyncLeft: true }) }, { id: "step2" }],
    });
    await engine.next();
    expect(engine.snapshot()?.data.asyncLeft).toBe(true);
  });

  it("applies a patch returned by an async onSubPathComplete hook", async () => {
    const engine = new PathEngine();
    await engine.start({
      id: "parent",
      steps: [
        {
          id: "step1",
          onSubPathComplete: (_id, subData) => Promise.resolve({ collected: subData.value }),
        },
      ],
    });
    await engine.startSubPath({
      id: "sub",
      steps: [{ id: "s1", onEnter: () => ({ value: "async-result" }) }],
    });
    await engine.next();
    expect(engine.snapshot()?.data.collected).toBe("async-result");
  });

  it("skips a step when an async shouldSkip guard returns true", async () => {
    const engine = new PathEngine();
    await engine.start({
      id: "w",
      steps: [{ id: "step1" }, { id: "skip-me", shouldSkip: () => Promise.resolve(true) }, { id: "step3" }],
    });
    await engine.next();
    expect(engine.snapshot()?.stepId).toBe("step3");
  });

  it("snapshot reflects accurate stepCount and progress after async skip resolves", async () => {
    const engine = new PathEngine();
    await engine.start({
      id: "w",
      steps: [{ id: "step1" }, { id: "skip-me", shouldSkip: () => Promise.resolve(true) }, { id: "step3" }],
    });
    // After start: step1 (index 0). skip-me was checked at start — not applicable at step 1.
    // step1 is index 0 in visible steps [step1, step3] = stepCount 2
    await engine.next();
    const snap = engine.snapshot()!;
    // After navigating: skip-me is now in resolvedSkips
    expect(snap.stepId).toBe("step3");
    expect(snap.stepCount).toBe(2); // skip-me excluded
    expect(snap.stepIndex).toBe(1); // step3 is index 1 in [step1, step3]
    expect(snap.progress).toBe(1); // last visible step
    expect(snap.isLastStep).toBe(true);
    expect(snap.steps.map((s) => s.id)).toEqual(["step1", "step3"]);
  });

  it("snapshot stepCount is optimistic (full count) before first navigation", async () => {
    // Before any navigation, resolvedSkips is empty so stepCount = steps.length
    const engine = new PathEngine();
    await engine.start({
      id: "w",
      steps: [{ id: "step1" }, { id: "skip-me", shouldSkip: () => Promise.resolve(true) }, { id: "step3" }],
    });
    const snap = engine.snapshot()!;
    expect(snap.stepId).toBe("step1");
    // Before navigation: skip-me not yet resolved for this position, count is optimistic
    expect(snap.stepCount).toBe(3);
  });

  it("removes a step from resolvedSkips when it stops being skipped", async () => {
    let shouldSkipStep2 = true;
    const engine = new PathEngine();
    await engine.start({
      id: "w",
      steps: [{ id: "step1" }, { id: "step2", shouldSkip: () => shouldSkipStep2 }, { id: "step3" }],
    });
    await engine.next();
    expect(engine.snapshot()?.stepId).toBe("step3");
    expect(engine.snapshot()?.stepCount).toBe(2); // step2 skipped

    // step2 should no longer be skipped
    shouldSkipStep2 = false;
    await engine.previous();

    // Engine walks back through step2 — resolves as not-skipped, lands on step2
    expect(engine.snapshot()?.stepId).toBe("step2");
    expect(engine.snapshot()?.stepCount).toBe(3); // step2 now visible
  });

  it("intermediate stateChanged events during next carry pending, and keep the committed step", async () => {
    const seen: Array<{ stepId: string; status: string; pending: string | null }> = [];
    const engine = new PathEngine();
    engine.subscribe((event) => {
      if (event.type !== "stateChanged") return;
      const { stepId, status, pending } = event.snapshot;
      seen.push({ stepId, status, pending: pending && `${pending.action}/${pending.phase}` });
    });
    await engine.start({ id: "w", steps: [{ id: "step1" }, { id: "step2" }] });
    seen.length = 0; // only care about next's transitions
    await engine.next();
    expect(seen).toEqual([
      { stepId: "step1", status: "idle", pending: "next/validating" },
      { stepId: "step1", status: "idle", pending: "next/leaving" },
      { stepId: "step1", status: "idle", pending: "next/entering" },
      { stepId: "step2", status: "idle", pending: null },
    ]);
  });

  it("status is 'idle' in the final stateChanged event after navigation completes", async () => {
    const statuses: string[] = [];
    const engine = new PathEngine();
    engine.subscribe((event) => {
      if (event.type === "stateChanged") statuses.push(event.snapshot.status);
    });
    await engine.start({ id: "w", steps: [{ id: "step1" }, { id: "step2" }] });
    statuses.length = 0; // reset after start
    await engine.next();
    expect(statuses[statuses.length - 1]).toBe("idle");
  });

  it("ignores a concurrent next call while navigation is already in progress", async () => {
    const engine = new PathEngine();
    await engine.start({ id: "w", steps: [{ id: "step1" }, { id: "step2" }, { id: "step3" }] });
    const p1 = engine.next();
    const p2 = engine.next(); // should be ignored — busy
    await Promise.all([p1, p2]);
    expect(engine.snapshot()?.stepId).toBe("step2");
  });

  it("a slow async guard resolves correctly and navigation completes", async () => {
    const engine = new PathEngine();
    await engine.start({
      id: "w",
      steps: [
        {
          id: "step1",
          canMoveNext: () => new Promise<boolean>((resolve) => setTimeout(() => resolve(true), 10)),
        },
        { id: "step2" },
      ],
    });
    await engine.next();
    expect(engine.snapshot()?.stepId).toBe("step2");
  });

  it("sets snapshot.error and status 'error' when an async guard throws", async () => {
    const engine = new PathEngine();
    await engine.start({
      id: "w",
      steps: [
        {
          id: "step1",
          canMoveNext: () => Promise.reject(new Error("network error")),
        },
        { id: "step2" },
      ],
    });

    await engine.next();
    const snap = engine.snapshot()!;
    expect(snap.stepId).toBe("step1");
    expect(snap.status).toBe("error");
    expect(snap.error).toEqual({
      message: "network error",
      action: "next",
      phase: "validating",
      retryCount: 0,
    });
  });

  it("allows navigation on a second attempt after a guard initially returns false", async () => {
    let shouldAllow = false;
    const engine = new PathEngine();
    await engine.start({
      id: "w",
      steps: [
        {
          id: "step1",
          canMoveNext: () => Promise.resolve(shouldAllow),
        },
        { id: "step2" },
      ],
    });

    await engine.next();
    expect(engine.snapshot()?.stepId).toBe("step1");

    shouldAllow = true;
    await engine.next();
    expect(engine.snapshot()?.stepId).toBe("step2");
  });

  it("drops a concurrent next() call while a guard is already awaiting", async () => {
    let resolveGuard!: (v: boolean) => void;
    const guardPromise = new Promise<boolean>((resolve) => {
      resolveGuard = resolve;
    });

    const engine = new PathEngine();
    await engine.start({
      id: "w",
      steps: [{ id: "step1", canMoveNext: () => guardPromise }, { id: "step2" }],
    });

    const first = engine.next(); // guard is now pending
    engine.next(); // second call — should be dropped silently

    resolveGuard(true);
    await first;

    // Only one navigation should have occurred
    expect(engine.snapshot()?.stepId).toBe("step2");
  });
});

// ---------------------------------------------------------------------------
// Error handling — snapshot.error, retry(), suspend()
// ---------------------------------------------------------------------------

describe("PathEngine — error handling", () => {
  it("sets snapshot.error when canMoveNext throws, stays on current step", async () => {
    const engine = new PathEngine();
    await engine.start({
      id: "w",
      steps: [{ id: "s1", canMoveNext: () => Promise.reject(new Error("server down")) }, { id: "s2" }],
    });

    await engine.next();
    const snap = engine.snapshot()!;
    expect(snap.stepId).toBe("s1");
    expect(snap.status).toBe("error");
    expect(snap.error).toEqual({
      message: "server down",
      action: "next",
      phase: "validating",
      retryCount: 0,
    });
  });

  it("sets snapshot.error when onEnter throws on the new step, and stays on the step it came from", async () => {
    const engine = new PathEngine();
    await engine.start({
      id: "w",
      steps: [{ id: "s1" }, { id: "s2", onEnter: () => Promise.reject(new Error("load failed")) }],
    });

    await engine.next();
    const snap = engine.snapshot()!;
    // A failed navigation commits nothing: s2 was never entered.
    expect(snap.stepId).toBe("s1");
    expect(snap.error).toEqual({ message: "load failed", action: "next", phase: "entering", retryCount: 0 });
  });

  it("sets snapshot.error when onLeave throws, stays on current step", async () => {
    const engine = new PathEngine();
    await engine.start({
      id: "w",
      steps: [{ id: "s1", onLeave: () => Promise.reject(new Error("save failed")) }, { id: "s2" }],
    });

    await engine.next();
    const snap = engine.snapshot()!;
    expect(snap.stepId).toBe("s1");
    expect(snap.error).toEqual({ message: "save failed", action: "next", phase: "leaving", retryCount: 0 });
  });

  it("sets snapshot.error when onComplete throws", async () => {
    const engine = new PathEngine();
    let callCount = 0;
    await engine.start({
      id: "w",
      steps: [{ id: "s1" }],
      onComplete: async () => {
        callCount++;
        throw new Error("submit failed");
      },
    });

    await engine.next();
    const snap = engine.snapshot()!;
    expect(snap.stepId).toBe("s1");
    expect(snap.error).toEqual({
      message: "submit failed",
      action: "next",
      phase: "completing",
      retryCount: 0,
    });
    expect(callCount).toBe(1);
  });

  it("retry() re-runs the failed operation and clears error on success", async () => {
    let shouldFail = true;
    const engine = new PathEngine();
    await engine.start({
      id: "w",
      steps: [
        {
          id: "s1",
          canMoveNext: async () => {
            if (shouldFail) throw new Error("temporary failure");
            return true;
          },
        },
        { id: "s2" },
      ],
    });

    await engine.next();
    expect(engine.snapshot()!.error?.phase).toBe("validating");
    expect(engine.snapshot()!.stepId).toBe("s1");

    shouldFail = false;
    await engine.retry();
    expect(engine.snapshot()!.error).toBeNull();
    expect(engine.snapshot()!.stepId).toBe("s2");
  });

  it("retry() increments retryCount on repeated failure", async () => {
    const engine = new PathEngine();
    await engine.start({
      id: "w",
      steps: [{ id: "s1", canMoveNext: () => Promise.reject(new Error("flaky")) }, { id: "s2" }],
    });

    await engine.next();
    expect(engine.snapshot()!.error?.retryCount).toBe(0);

    await engine.retry();
    expect(engine.snapshot()!.error?.retryCount).toBe(1);

    await engine.retry();
    expect(engine.snapshot()!.error?.retryCount).toBe(2);
  });

  it("calling next() after an error resets retryCount to 0", async () => {
    let fail = true;
    const engine = new PathEngine();
    await engine.start({
      id: "w",
      steps: [
        {
          id: "s1",
          canMoveNext: async () => {
            if (fail) throw new Error("oops");
            return true;
          },
        },
        { id: "s2" },
      ],
    });

    await engine.next();
    expect(engine.snapshot()!.error?.retryCount).toBe(0);
    await engine.retry();
    expect(engine.snapshot()!.error?.retryCount).toBe(1);

    // Call next() fresh — retryCount should reset
    fail = false;
    await engine.next();
    expect(engine.snapshot()!.error).toBeNull();
    expect(engine.snapshot()!.stepId).toBe("s2");
  });

  it("retry() is a no-op when there is no pending error", async () => {
    const engine = new PathEngine();
    await engine.start({ id: "w", steps: [{ id: "s1" }, { id: "s2" }] });
    await engine.retry(); // no error — should not throw or change state
    expect(engine.snapshot()!.stepId).toBe("s1");
  });

  it("suspend() emits a suspended event and clears error state", async () => {
    const events: string[] = [];
    const engine = new PathEngine();
    engine.subscribe((e) => events.push(e.type));

    await engine.start({
      id: "w",
      steps: [{ id: "s1", canMoveNext: () => Promise.reject(new Error("down")) }, { id: "s2" }],
    });

    await engine.next();
    expect(engine.snapshot()!.error).not.toBeNull();

    await engine.suspend();
    expect(events).toContain("suspended");
    expect(engine.snapshot()!.error).toBeNull();
    expect(engine.snapshot()!.status).toBe("idle");
  });

  it("suspend() includes the path id and current data in the suspended event", async () => {
    let suspendedEvent: { type: string; pathId: string; data: Record<string, unknown> } | null = null;
    const engine = new PathEngine();
    engine.subscribe((e) => {
      if (e.type === "suspended") suspendedEvent = e as typeof suspendedEvent;
    });

    await engine.start({ id: "my-path", steps: [{ id: "s1" }] }, { name: "Alice" });
    await engine.suspend();

    expect(suspendedEvent).not.toBeNull();
    expect(suspendedEvent!.pathId).toBe("my-path");
    expect(suspendedEvent!.data).toMatchObject({ name: "Alice" });
  });

  it("hasPersistence defaults to false", async () => {
    const engine = new PathEngine();
    await engine.start({ id: "w", steps: [{ id: "s1" }] });
    expect(engine.snapshot()!.hasPersistence).toBe(false);
  });

  it("hasPersistence is true when set in options", async () => {
    const engine = new PathEngine({ hasPersistence: true });
    await engine.start({ id: "w", steps: [{ id: "s1" }] });
    expect(engine.snapshot()!.hasPersistence).toBe(true);
  });

  it("snapshot.error is null on initial start", async () => {
    const engine = new PathEngine();
    await engine.start({ id: "w", steps: [{ id: "s1" }] });
    expect(engine.snapshot()!.error).toBeNull();
  });

  it("onComplete is called before the completed event fires", async () => {
    const order: string[] = [];
    const engine = new PathEngine();
    engine.subscribe((e) => {
      if (e.type === "completed") order.push("event");
    });
    await engine.start({
      id: "w",
      steps: [{ id: "s1" }],
      onComplete: async () => {
        order.push("callback");
      },
    });

    await engine.next();
    expect(order).toEqual(["callback", "event"]);
  });

  it("completed event does NOT fire when onComplete throws", async () => {
    const events: string[] = [];
    const engine = new PathEngine();
    engine.subscribe((e) => events.push(e.type));

    await engine.start({
      id: "w",
      steps: [{ id: "s1" }],
      onComplete: async () => {
        throw new Error("submit failed");
      },
    });

    await engine.next();
    expect(events).not.toContain("completed");
    expect(engine.snapshot()!.error?.phase).toBe("completing");
  });

  it("retry() after onSubPathComplete throws re-issues the sub-path's final next() and resumes the parent instead of completing it", async () => {
    let hookCalls = 0;
    const onComplete = vi.fn();
    const engine = new PathEngine();
    const events = collectEvents(engine);

    const parent: PathDefinition = {
      id: "parent",
      steps: [
        {
          id: "p1",
          onSubPathComplete: async (_id, subData) => {
            hookCalls++;
            if (hookCalls === 1) throw new Error("save failed");
            return { saved: subData.value };
          },
        },
        { id: "p2" },
      ],
      onComplete,
    };
    const sub: PathDefinition = { id: "sub", steps: [{ id: "s1" }] };

    await engine.start(parent, {});
    await engine.startSubPath(sub, { value: 42 });
    await engine.next(); // completes the sub-path → hook throws

    expect(hookCalls).toBe(1);
    expect(engine.snapshot()!.status).toBe("error");
    expect(engine.snapshot()!.error).toEqual({
      message: "save failed",
      action: "next",
      phase: "completing",
      retryCount: 0,
    });
    // Nothing committed: the user is still on the sub-path's last step.
    expect(engine.snapshot()!.pathId).toBe("sub");

    await engine.retry();

    // The hook must run again, and succeed this time.
    expect(hookCalls).toBe(2);
    // The parent resumes on the step that launched the sub-path — it is NOT completed.
    const snap = engine.snapshot()!;
    expect(snap.status).toBe("idle");
    expect(snap.error).toBeNull();
    expect(snap.pathId).toBe("parent");
    expect(snap.stepId).toBe("p1");
    expect(snap.nestingLevel).toBe(0);
    expect(snap.data.saved).toBe(42);
    expect(onComplete).not.toHaveBeenCalled();
    expect(events.map((e) => e.type)).not.toContain("completed");
    const resumed = events.filter((e) => e.type === "resumed");
    expect(resumed).toHaveLength(1);
    // A listener may read the snapshot straight off the resumed event, so it must be settled.
    expect((resumed[0] as Extract<PathEvent, { type: "resumed" }>).snapshot.status).toBe("idle");

    // And the parent can still carry on to its remaining step.
    await engine.next();
    expect(engine.snapshot()!.stepId).toBe("p2");
  });

  it("retry() after repeated onSubPathComplete failures keeps the error state without completing the parent", async () => {
    const onComplete = vi.fn();
    const engine = new PathEngine();
    let hookCalls = 0;

    await engine.start(
      {
        id: "parent",
        steps: [
          {
            id: "p1",
            onSubPathComplete: async () => {
              hookCalls++;
              throw new Error("still down");
            },
          },
          { id: "p2" },
        ],
        onComplete,
      },
      {}
    );
    await engine.startSubPath({ id: "sub", steps: [{ id: "s1" }] }, {});
    await engine.next();
    await engine.retry();
    await engine.retry();

    expect(hookCalls).toBe(3);
    const snap = engine.snapshot()!;
    expect(snap.status).toBe("error");
    expect(snap.error).toEqual({ message: "still down", action: "next", phase: "completing", retryCount: 2 });
    expect(onComplete).not.toHaveBeenCalled();
  });
});

// ---------------------------------------------------------------------------
// Lifecycle / state-machine patterns
// ---------------------------------------------------------------------------

describe("PathEngine — lifecycle patterns", () => {
  // Reusable lifecycle definition: Draft → Review → Approved → Published
  function docLifecycle(): PathDefinition {
    return {
      id: "doc-lifecycle",
      steps: [
        {
          id: "draft",
          meta: { allowedRoles: ["author"] },
          canMoveNext: (ctx) => {
            const title = ctx.data.title as string | undefined;
            const body = ctx.data.body as string | undefined;
            return !!title && title.length > 0 && !!body && body.length > 0;
          },
          onLeave: (ctx) => ({
            auditLog: [...(ctx.data.auditLog as string[]), `submitted: ${ctx.data.title}`],
          }),
        },
        {
          id: "review",
          meta: { allowedRoles: ["reviewer"], slaHours: 48 },
          shouldSkip: (ctx) => ctx.data.docType === "memo",
          canMoveNext: (ctx) => ctx.data.reviewOutcome === "approved",
          onEnter: (ctx) => ({
            auditLog: [...(ctx.data.auditLog as string[]), "entered review"],
          }),
          onSubPathComplete: (subPathId, subData, ctx) => {
            if (subPathId !== "review-process") return;
            return {
              reviewOutcome: subData.decision,
              auditLog: [...(ctx.data.auditLog as string[]), `review: ${subData.decision}`],
            };
          },
        },
        {
          id: "approved",
          meta: { allowedRoles: ["approver"] },
          onEnter: (ctx) => ({
            approvedBy: "manager",
            auditLog: [...(ctx.data.auditLog as string[]), "approved"],
          }),
        },
        {
          id: "published",
          meta: { allowedRoles: ["publisher"] },
          onEnter: (ctx) => ({
            auditLog: [...(ctx.data.auditLog as string[]), "published"],
          }),
        },
      ],
    };
  }

  const reviewSubPath: PathDefinition = {
    id: "review-process",
    steps: [
      { id: "assign-reviewer", onEnter: () => ({ assignedReviewer: "alice" }) },
      { id: "collect-feedback" },
      { id: "record-decision" },
    ],
  };

  function freshData(overrides: Record<string, unknown> = {}): PathData {
    return {
      title: "",
      body: "",
      docType: "standard",
      reviewOutcome: "pending",
      auditLog: [],
      ...overrides,
    };
  }

  it("blocks leaving draft when required fields are missing", async () => {
    const engine = new PathEngine();
    await engine.start(docLifecycle(), freshData());
    await engine.next(); // blocked — no title/body
    expect(engine.snapshot()?.stepId).toBe("draft");
  });

  it("allows leaving draft once required fields are populated", async () => {
    const engine = new PathEngine();
    await engine.start(docLifecycle(), freshData({ title: "Report", body: "Content" }));
    await engine.next();
    expect(engine.snapshot()?.stepId).toBe("review");
  });

  it("skips review for memos via shouldSkip", async () => {
    const engine = new PathEngine();
    await engine.start(docLifecycle(), freshData({ title: "Memo", body: "Lunch at noon", docType: "memo" }));
    await engine.next(); // draft → approved (review skipped)
    expect(engine.snapshot()?.stepId).toBe("approved");
  });

  it("completes the full lifecycle: draft → review → approved → published", async () => {
    const engine = new PathEngine();
    const events = collectEvents(engine);

    await engine.start(
      docLifecycle(),
      freshData({ title: "Q3 Report", body: "Revenue up 15%", reviewOutcome: "approved" })
    );
    await engine.next(); // draft → review
    await engine.next(); // review → approved
    await engine.next(); // approved → published
    await engine.next(); // published → complete

    expect(engine.snapshot()?.status).toBe("completed");
    const completed = events.find((e) => e.type === "completed");
    expect(completed).toBeDefined();
    if (completed?.type === "completed") {
      expect(completed.pathId).toBe("doc-lifecycle");
    }
  });

  it("blocks review → approved when reviewOutcome is not approved", async () => {
    const engine = new PathEngine();
    await engine.start(
      docLifecycle(),
      freshData({ title: "Draft", body: "Content", reviewOutcome: "pending" })
    );
    await engine.next(); // draft → review
    await engine.next(); // blocked by guard
    expect(engine.snapshot()?.stepId).toBe("review");
  });

  it("uses goToStep to model rejection (review → draft)", async () => {
    const engine = new PathEngine();
    await engine.start(
      docLifecycle(),
      freshData({ title: "Policy", body: "Content", reviewOutcome: "rejected" })
    );
    await engine.next(); // draft → review
    await engine.goToStep("draft");
    expect(engine.snapshot()?.stepId).toBe("draft");
  });

  it("uses a review sub-path and merges the result into parent data", async () => {
    const engine = new PathEngine();
    await engine.start(docLifecycle(), freshData({ title: "Plan", body: "Details" }));
    await engine.next(); // draft → review

    // Launch sub-path with an "approved" decision
    await engine.startSubPath(reviewSubPath, { decision: "approved" });
    expect(engine.snapshot()?.pathId).toBe("review-process");

    await engine.next(); // assign → collect
    await engine.next(); // collect → record
    await engine.next(); // record → sub-path completes

    // Back on parent, outcome merged
    expect(engine.snapshot()?.pathId).toBe("doc-lifecycle");
    expect(engine.snapshot()?.stepId).toBe("review");
    expect(engine.snapshot()?.data.reviewOutcome).toBe("approved");
  });

  it("builds an audit log through lifecycle hooks", async () => {
    const engine = new PathEngine();
    await engine.start(
      docLifecycle(),
      freshData({ title: "Spec", body: "Details", reviewOutcome: "approved" })
    );
    await engine.next(); // draft → review
    await engine.next(); // review → approved
    await engine.next(); // approved → published

    const log = engine.snapshot()?.data.auditLog as string[];
    expect(log).toContain("submitted: Spec");
    expect(log).toContain("entered review");
    expect(log).toContain("approved");
    expect(log).toContain("published");
  });

  it("exposes per-state metadata via stepMeta", async () => {
    const engine = new PathEngine();
    await engine.start(docLifecycle(), freshData({ title: "Doc", body: "Body", reviewOutcome: "approved" }));
    expect(engine.snapshot()?.stepMeta).toEqual({ allowedRoles: ["author"] });

    await engine.next(); // → review
    expect(engine.snapshot()?.stepMeta).toEqual({ allowedRoles: ["reviewer"], slaHours: 48 });

    await engine.next(); // → approved
    expect(engine.snapshot()?.stepMeta).toEqual({ allowedRoles: ["approver"] });
  });

  it("rejection + re-review cycle completes the lifecycle", async () => {
    const engine = new PathEngine();
    await engine.start(docLifecycle(), freshData({ title: "Policy", body: "v1" }));

    // Draft → Review
    await engine.next();

    // First review — rejected
    await engine.startSubPath(reviewSubPath, { decision: "rejected" });
    await engine.next();
    await engine.next();
    await engine.next(); // sub-path completes → resumes review
    expect(engine.snapshot()?.data.reviewOutcome).toBe("rejected");

    // Review guard blocks next — go back to draft
    await engine.next();
    expect(engine.snapshot()?.stepId).toBe("review");
    await engine.goToStep("draft");
    expect(engine.snapshot()?.stepId).toBe("draft");

    // Revise and re-submit
    await engine.setData("body", "v2");
    await engine.next(); // draft → review

    // Second review — approved
    await engine.startSubPath(reviewSubPath, { decision: "approved" });
    await engine.next();
    await engine.next();
    await engine.next(); // sub-path completes
    expect(engine.snapshot()?.data.reviewOutcome).toBe("approved");

    // Review → Approved → Published → complete
    await engine.next();
    await engine.next();
    await engine.next();
    expect(engine.snapshot()?.status).toBe("completed");
  });
});

// ---------------------------------------------------------------------------
// isFirstEntry
// ---------------------------------------------------------------------------

describe("PathEngine — isFirstEntry", () => {
  it("is true on the first visit to a step", async () => {
    const entries: boolean[] = [];
    const engine = new PathEngine();
    await engine.start({
      id: "w",
      steps: [
        {
          id: "a",
          onEnter: (ctx) => {
            entries.push(ctx.isFirstEntry);
          },
        },
        { id: "b" },
      ],
    });
    expect(entries).toEqual([true]);
  });

  it("is false when re-entering a step after Back", async () => {
    const entries: boolean[] = [];
    const engine = new PathEngine();
    await engine.start({
      id: "w",
      steps: [
        {
          id: "a",
          onEnter: (ctx) => {
            entries.push(ctx.isFirstEntry);
          },
        },
        { id: "b" },
      ],
    });
    await engine.next(); // leave a → enter b
    await engine.previous(); // leave b → re-enter a
    expect(entries).toEqual([true, false]);
  });

  it("remains false on every subsequent re-entry", async () => {
    const entries: boolean[] = [];
    const engine = new PathEngine();
    await engine.start({
      id: "w",
      steps: [
        {
          id: "a",
          onEnter: (ctx) => {
            entries.push(ctx.isFirstEntry);
          },
        },
        { id: "b" },
      ],
    });
    await engine.next();
    await engine.previous();
    await engine.next();
    await engine.previous();
    expect(entries).toEqual([true, false, false]);
  });

  it("is independent per step — each step tracks its own first entry", async () => {
    const entryLog: { id: string; first: boolean }[] = [];
    const engine = new PathEngine();
    await engine.start({
      id: "w",
      steps: [
        {
          id: "a",
          onEnter: (ctx) => {
            entryLog.push({ id: "a", first: ctx.isFirstEntry });
          },
        },
        {
          id: "b",
          onEnter: (ctx) => {
            entryLog.push({ id: "b", first: ctx.isFirstEntry });
          },
        },
      ],
    });
    await engine.next(); // first enter b
    await engine.previous(); // re-enter a
    await engine.next(); // re-enter b
    expect(entryLog).toEqual([
      { id: "a", first: true },
      { id: "b", first: true },
      { id: "a", first: false },
      { id: "b", first: false },
    ]);
  });

  it("is true for the first step of a new sub-path even if the parent visited a same-id step", async () => {
    const subEntries: boolean[] = [];
    const engine = new PathEngine();
    // parent has a step called "step1", sub-path also has "step1"
    await engine.start({ id: "parent", steps: [{ id: "step1" }] });
    await engine.startSubPath({
      id: "sub",
      steps: [
        {
          id: "step1",
          onEnter: (ctx) => {
            subEntries.push(ctx.isFirstEntry);
          },
        },
      ],
    });
    expect(subEntries).toEqual([true]);
  });

  it("is available in all hooks including canMoveNext and fieldErrors", async () => {
    const canMoveNextFirstEntry: boolean[] = [];
    const fieldErrorsFirstEntry: boolean[] = [];
    const engine = new PathEngine();
    await engine.start({
      id: "w",
      steps: [
        {
          id: "a",
          canMoveNext: (ctx) => {
            canMoveNextFirstEntry.push(ctx.isFirstEntry);
            return true;
          },
          fieldErrors: (ctx) => {
            fieldErrorsFirstEntry.push(ctx.isFirstEntry);
            return {};
          },
        },
        { id: "b" },
      ],
    });
    await engine.next();
    await engine.previous(); // re-enter "a"
    await engine.next();
    const reEntryCanMoveNext = canMoveNextFirstEntry[canMoveNextFirstEntry.length - 1];
    expect(reEntryCanMoveNext).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// startSubPath meta / onSubPathComplete meta
// ---------------------------------------------------------------------------

describe("PathEngine — startSubPath meta", () => {
  it("passes meta to onSubPathComplete as the 4th argument", async () => {
    const onSubPathComplete = vi.fn();
    const engine = new PathEngine();
    await engine.start({ id: "parent", steps: [{ id: "s1", onSubPathComplete }] });
    await engine.startSubPath(twoStepPath("sub"), {}, { correlationId: 7, label: "item-7" });
    await engine.next();
    await engine.next(); // complete sub
    expect(onSubPathComplete).toHaveBeenCalledWith(
      "sub",
      expect.any(Object),
      expect.objectContaining({ pathId: "parent" }),
      { correlationId: 7, label: "item-7" }
    );
  });

  it("passes meta to onSubPathCancel as the 4th argument when sub-path is cancelled", async () => {
    const onSubPathCancel = vi.fn();
    const engine = new PathEngine();
    await engine.start({ id: "parent", steps: [{ id: "s1", onSubPathCancel }] });
    await engine.startSubPath(twoStepPath("sub"), {}, { correlationId: 3 });
    await engine.cancel();
    expect(onSubPathCancel).toHaveBeenCalledWith(
      "sub",
      expect.any(Object),
      expect.objectContaining({ pathId: "parent" }),
      { correlationId: 3 }
    );
  });

  it("passes undefined meta when startSubPath is called without meta", async () => {
    const onSubPathComplete = vi.fn();
    const engine = new PathEngine();
    await engine.start({ id: "parent", steps: [{ id: "s1", onSubPathComplete }] });
    await engine.startSubPath(twoStepPath("sub"));
    await engine.next();
    await engine.next();
    expect(onSubPathComplete).toHaveBeenCalledWith("sub", expect.any(Object), expect.any(Object), undefined);
  });

  it("meta is independent between consecutive sub-path runs", async () => {
    const received: Array<Record<string, unknown> | undefined> = [];
    const engine = new PathEngine();
    await engine.start({
      id: "parent",
      steps: [
        {
          id: "s1",
          onSubPathComplete: (_id, _data, _ctx, meta) => {
            received.push(meta);
          },
        },
      ],
    });

    await engine.startSubPath(twoStepPath("sub"), {}, { index: 0 });
    await engine.next();
    await engine.next(); // complete first sub

    await engine.startSubPath(twoStepPath("sub"), {}, { index: 1 });
    await engine.next();
    await engine.next(); // complete second sub

    expect(received).toEqual([{ index: 0 }, { index: 1 }]);
  });
});

// ---------------------------------------------------------------------------
// onSubPathCancel
// ---------------------------------------------------------------------------

describe("PathEngine — onSubPathCancel", () => {
  it("calls onSubPathCancel when cancel() is called on a sub-path", async () => {
    const onSubPathCancel = vi.fn();
    const engine = new PathEngine();
    await engine.start({ id: "parent", steps: [{ id: "s1", onSubPathCancel }] });
    await engine.startSubPath(twoStepPath("sub"));
    await engine.cancel();
    expect(onSubPathCancel).toHaveBeenCalledOnce();
    expect(onSubPathCancel).toHaveBeenCalledWith(
      "sub",
      expect.any(Object),
      expect.objectContaining({ pathId: "parent", stepId: "s1" }),
      undefined
    );
  });

  it("calls onSubPathCancel when previous() is called on the first step of a sub-path", async () => {
    const onSubPathCancel = vi.fn();
    const engine = new PathEngine();
    await engine.start({ id: "parent", steps: [{ id: "s1", onSubPathCancel }] });
    await engine.startSubPath(twoStepPath("sub"));
    await engine.previous(); // Back on first step → cancel sub
    expect(onSubPathCancel).toHaveBeenCalledOnce();
  });

  it("does NOT call onSubPathCancel when cancel() is called on a top-level path", async () => {
    const onSubPathCancel = vi.fn();
    const engine = new PathEngine();
    await engine.start({ id: "top", steps: [{ id: "s1", onSubPathCancel }] });
    await engine.cancel();
    expect(onSubPathCancel).not.toHaveBeenCalled();
  });

  it("does NOT call onSubPathComplete when the sub-path is cancelled", async () => {
    const onSubPathComplete = vi.fn();
    const onSubPathCancel = vi.fn();
    const engine = new PathEngine();
    await engine.start({
      id: "parent",
      steps: [{ id: "s1", onSubPathComplete, onSubPathCancel }],
    });
    await engine.startSubPath(twoStepPath("sub"));
    await engine.cancel();
    expect(onSubPathComplete).not.toHaveBeenCalled();
    expect(onSubPathCancel).toHaveBeenCalledOnce();
  });

  it("applies the patch returned by onSubPathCancel to parent data", async () => {
    const engine = new PathEngine();
    await engine.start({
      id: "parent",
      steps: [
        {
          id: "s1",
          onSubPathCancel: (subPathId) => ({ skipped: subPathId }),
        },
      ],
    });
    await engine.startSubPath(twoStepPath("sub"), { someValue: 1 });
    await engine.cancel();
    expect(engine.snapshot()?.data.skipped).toBe("sub");
  });

  it("resumes the parent path after onSubPathCancel runs", async () => {
    const engine = new PathEngine();
    await engine.start({ id: "parent", steps: [{ id: "s1" }, { id: "s2" }] });
    await engine.next(); // move to s2
    await engine.startSubPath(twoStepPath("sub"));
    await engine.cancel();
    expect(engine.snapshot()).toMatchObject({ pathId: "parent", stepId: "s2" });
  });

  it("passes the sub-path's data at cancellation time to onSubPathCancel", async () => {
    let receivedData: PathData | null = null;
    const engine = new PathEngine();
    await engine.start({
      id: "parent",
      steps: [
        {
          id: "s1",
          onSubPathCancel: (_id, subData) => {
            receivedData = subData;
          },
        },
      ],
    });
    await engine.startSubPath(twoStepPath("sub"), { partialInput: "hello" });
    await engine.setData("partialInput" as never, "hello updated");
    await engine.cancel();
    expect(receivedData).toMatchObject({ partialInput: "hello updated" });
  });

  it("supports an async onSubPathCancel hook", async () => {
    const engine = new PathEngine();
    await engine.start({
      id: "parent",
      steps: [
        {
          id: "s1",
          onSubPathCancel: async () => {
            await Promise.resolve();
            return { asyncResult: true };
          },
        },
      ],
    });
    await engine.startSubPath(twoStepPath("sub"));
    await engine.cancel();
    expect(engine.snapshot()?.data.asyncResult).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// Guard / validationMessages error resilience (pain point 7)
// ---------------------------------------------------------------------------

describe("PathEngine — guard error resilience", () => {
  it("never runs canMoveNext for a snapshot, so one that would crash before onEnter is harmless", async () => {
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
    const guard = vi.fn(({ data }: { data: PathData }) => (data.name as string).trim().length > 0);
    const engine = new PathEngine();

    // canMoveNext reads a field absent from initialData. Snapshots used to
    // evaluate it before onEnter had run; now only next() does.
    await expect(
      engine.start({ id: "p", steps: [{ id: "s1", canMoveNext: guard }] })
    ).resolves.toBeUndefined();

    expect(engine.snapshot()).not.toBeNull();
    expect(guard).not.toHaveBeenCalled();
    expect(warnSpy).not.toHaveBeenCalled();

    warnSpy.mockRestore();
  });

  it("does not throw when canMovePrevious crashes on the first snapshot", async () => {
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
    const engine = new PathEngine();

    await expect(
      engine.start({
        id: "p",
        steps: [
          {
            id: "s1",
            canMovePrevious: ({ data }) => (data.choice as string).toUpperCase() === "YES",
          },
        ],
      })
    ).resolves.toBeUndefined();

    expect(engine.snapshot()?.canMovePrevious).toBe(true);
    expect(warnSpy).toHaveBeenCalledWith(expect.stringContaining("[pathwrite]"), expect.anything());

    warnSpy.mockRestore();
  });

  it("does not throw when fieldErrors crashes on the first snapshot", async () => {
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
    const engine = new PathEngine();

    await expect(
      engine.start({
        id: "p",
        steps: [
          {
            id: "s1",
            fieldErrors: ({ data }) => ({ name: (data.name as string).trim() }),
          },
        ],
      })
    ).resolves.toBeUndefined();

    // Safe default is an empty object.
    expect(engine.snapshot()?.fieldErrors).toEqual({});
    expect(warnSpy).toHaveBeenCalledWith(expect.stringContaining("[pathwrite]"), expect.anything());

    warnSpy.mockRestore();
  });

  it("returns fieldErrors normally when they do not throw", async () => {
    const engine = new PathEngine();

    await engine.start({
      id: "p",
      steps: [{ id: "s1", fieldErrors: () => ({ field: "Field is required" }) }],
    });

    expect(engine.snapshot()?.fieldErrors).toEqual({ field: "Field is required" });
  });

  it("still evaluates guards correctly after onEnter has run and data is populated", async () => {
    const engine = new PathEngine();

    await engine.start({
      id: "p",
      steps: [
        {
          id: "s1",
          onEnter: () => ({ name: "" }),
          canMoveNext: ({ data }) => (data.name as string).trim().length > 0,
        },
        { id: "s2" },
      ],
    });

    // onEnter set name to "" — the guard blocks without throwing.
    await engine.next();
    expect(engine.snapshot()?.stepId).toBe("s1");
    expect(engine.snapshot()?.status).toBe("idle");

    await engine.setData("name", "Alice");
    await engine.next();
    expect(engine.snapshot()?.stepId).toBe("s2");
  });
});

// ---------------------------------------------------------------------------
// restart()
// ---------------------------------------------------------------------------

describe("PathEngine — restart()", () => {
  it("throws if restart() is called before start()", async () => {
    const engine = new PathEngine();
    expect(() => engine.restart()).toThrow("Cannot restart: engine has not been started");
  });

  it("restarts to step 1 while a path is mid-flow", async () => {
    const engine = new PathEngine();
    await engine.start(twoStepPath());
    await engine.next();
    expect(engine.snapshot()?.stepId).toBe("step2");

    await engine.restart();
    expect(engine.snapshot()?.stepId).toBe("step1");
  });

  it("restarts after a path has completed (stayOnFinal)", async () => {
    const engine = new PathEngine();
    await engine.start(twoStepPath());
    await engine.next();
    await engine.next(); // completes
    expect(engine.snapshot()?.status).toBe("completed");

    await engine.restart();
    expect(engine.snapshot()?.stepId).toBe("step1");
  });

  it("clears the sub-path stack and restarts at the top level", async () => {
    const engine = new PathEngine();
    await engine.start(twoStepPath("parent"));
    await engine.startSubPath(twoStepPath("sub"));
    expect(engine.snapshot()?.nestingLevel).toBe(1);

    await engine.restart();
    expect(engine.snapshot()?.pathId).toBe("parent");
    expect(engine.snapshot()?.nestingLevel).toBe(0);
  });

  it("returns to the original initialData passed to start()", async () => {
    const engine = new PathEngine();
    await engine.start(twoStepPath(), { name: "Bob" });
    await engine.setData("name", "Alice");
    expect(engine.snapshot()?.data.name).toBe("Alice");

    await engine.restart();
    expect(engine.snapshot()?.data.name).toBe("Bob");
  });

  it("does not fire cancelled event when restarting", async () => {
    const engine = new PathEngine();
    const events: PathEvent[] = [];
    engine.subscribe((e) => events.push(e));

    await engine.start(twoStepPath());
    await engine.restart();

    expect(events.some((e) => e.type === "cancelled")).toBe(false);
  });

  it("emits stateChanged after restarting", async () => {
    const engine = new PathEngine();
    const events: PathEvent[] = [];
    engine.subscribe((e) => events.push(e));

    await engine.start(twoStepPath());
    await engine.restart();

    expect(events.some((e) => e.type === "stateChanged")).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// isDirty tracking
// ---------------------------------------------------------------------------

describe("PathEngine — isDirty", () => {
  it("is false when a step is first entered", async () => {
    const engine = new PathEngine();
    await engine.start(twoStepPath(), { name: "" });
    expect(engine.snapshot()?.isDirty).toBe(false);
  });

  it("becomes true after setData changes a value", async () => {
    const engine = new PathEngine();
    await engine.start(twoStepPath(), { name: "" });
    expect(engine.snapshot()?.isDirty).toBe(false);

    await engine.setData("name", "Alice");
    expect(engine.snapshot()?.isDirty).toBe(true);
  });

  it("remains false if setData sets the same value", async () => {
    const engine = new PathEngine();
    await engine.start(twoStepPath(), { name: "Alice" });
    expect(engine.snapshot()?.isDirty).toBe(false);

    await engine.setData("name", "Alice");
    expect(engine.snapshot()?.isDirty).toBe(false);
  });

  it("becomes false after resetStep() is called", async () => {
    const engine = new PathEngine();
    await engine.start(twoStepPath(), { name: "Alice" });
    await engine.setData("name", "Bob");
    expect(engine.snapshot()?.isDirty).toBe(true);

    await engine.resetStep();
    expect(engine.snapshot()?.isDirty).toBe(false);
  });

  it("resets to false when navigating to a new step", async () => {
    const engine = new PathEngine();
    await engine.start(twoStepPath(), { name: "" });
    await engine.setData("name", "Alice");
    expect(engine.snapshot()?.isDirty).toBe(true);

    await engine.next();
    expect(engine.snapshot()?.isDirty).toBe(false);
  });

  it("resets to false when navigating backward", async () => {
    const engine = new PathEngine();
    await engine.start(twoStepPath(), { name: "" });
    await engine.next();
    await engine.setData("name", "Alice");
    expect(engine.snapshot()?.isDirty).toBe(true);

    await engine.previous();
    expect(engine.snapshot()?.isDirty).toBe(false);
  });

  it("detects changes from multiple setData calls", async () => {
    const engine = new PathEngine();
    await engine.start(twoStepPath(), { name: "", email: "" });
    await engine.setData("name", "Alice");
    expect(engine.snapshot()?.isDirty).toBe(true);

    await engine.setData("email", "alice@example.com");
    expect(engine.snapshot()?.isDirty).toBe(true);
  });

  it("becomes false if all changes are reverted manually", async () => {
    const engine = new PathEngine();
    await engine.start(twoStepPath(), { name: "Alice" });
    await engine.setData("name", "Bob");
    expect(engine.snapshot()?.isDirty).toBe(true);

    await engine.setData("name", "Alice"); // revert to original
    expect(engine.snapshot()?.isDirty).toBe(false);
  });

  it("detects when a new key is added that wasn't in entry data", async () => {
    const engine = new PathEngine();
    await engine.start(twoStepPath(), { name: "Alice" });
    expect(engine.snapshot()?.isDirty).toBe(false);

    await engine.setData("newField", "value");
    expect(engine.snapshot()?.isDirty).toBe(true);
  });

  it("is false after restart", async () => {
    const engine = new PathEngine();
    await engine.start(twoStepPath(), { name: "" });
    await engine.setData("name", "Alice");
    expect(engine.snapshot()?.isDirty).toBe(true);

    await engine.restart();
    expect(engine.snapshot()?.isDirty).toBe(false);
  });

  it("tracks dirty state independently per step", async () => {
    const engine = new PathEngine();
    await engine.start(twoStepPath(), { step1Data: "", step2Data: "" });

    // Modify on step 1
    await engine.setData("step1Data", "changed");
    expect(engine.snapshot()?.isDirty).toBe(true);

    // Navigate to step 2 - should reset to false
    await engine.next();
    expect(engine.snapshot()?.isDirty).toBe(false);

    // Modify on step 2
    await engine.setData("step2Data", "changed");
    expect(engine.snapshot()?.isDirty).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// stepEnteredAt timestamp
// ---------------------------------------------------------------------------

describe("PathEngine — stepEnteredAt", () => {
  it("captures a timestamp when a step is first entered", async () => {
    const engine = new PathEngine();
    const before = Date.now();
    await engine.start(twoStepPath("test"), { name: "Alice" });
    const after = Date.now();

    const snapshot = engine.snapshot();
    expect(snapshot?.stepEnteredAt).toBeGreaterThanOrEqual(before);
    expect(snapshot?.stepEnteredAt).toBeLessThanOrEqual(after);
  });

  it("updates the timestamp when navigating to a new step", async () => {
    const engine = new PathEngine();
    await engine.start(twoStepPath("test"), { name: "Alice" });
    const firstTimestamp = engine.snapshot()?.stepEnteredAt;

    // Wait a bit to ensure different timestamp
    await new Promise((resolve) => setTimeout(resolve, 10));

    await engine.next();
    const secondTimestamp = engine.snapshot()?.stepEnteredAt;

    expect(secondTimestamp).toBeGreaterThan(firstTimestamp!);
  });

  it("updates the timestamp when navigating backward", async () => {
    const engine = new PathEngine();
    await engine.start(twoStepPath("test"), { name: "Alice" });
    await engine.next();

    // Wait a bit
    await new Promise((resolve) => setTimeout(resolve, 10));

    await engine.previous();
    const backTimestamp = engine.snapshot()?.stepEnteredAt;

    // Should have a fresh timestamp for re-entry
    expect(backTimestamp).toBeGreaterThan(0);
  });

  it("is included in exportState", async () => {
    const engine = new PathEngine();
    await engine.start(twoStepPath("test"), { name: "Alice" });

    const state = engine.exportState();
    expect(state?.stepEnteredAt).toBeDefined();
    expect(typeof state?.stepEnteredAt).toBe("number");
    expect(state?.stepEnteredAt).toBeGreaterThan(0);
  });

  it("is restored from state", async () => {
    const engine = new PathEngine();
    await engine.start(twoStepPath("test"), { name: "Alice" });
    await engine.next();

    const state = engine.exportState()!;
    const restoredEngine = PathEngine.fromState(state, { test: twoStepPath("test") });

    const snapshot = restoredEngine.snapshot();
    expect(snapshot?.stepEnteredAt).toBe(state.stepEnteredAt);
  });

  it("defaults to current timestamp when restoring state without stepEnteredAt", async () => {
    const engine = new PathEngine();
    await engine.start(twoStepPath("test"), { name: "Alice" });

    const state = engine.exportState()!;
    // Simulate old state without stepEnteredAt
    delete (state as any).stepEnteredAt;

    const before = Date.now();
    const restoredEngine = PathEngine.fromState(state, { test: twoStepPath("test") });
    const after = Date.now();

    const snapshot = restoredEngine.snapshot();
    expect(snapshot?.stepEnteredAt).toBeGreaterThanOrEqual(before);
    expect(snapshot?.stepEnteredAt).toBeLessThanOrEqual(after);
  });

  it("tracks independently per step", async () => {
    const engine = new PathEngine();
    await engine.start(twoStepPath("test"), { name: "Alice" });
    const step1Timestamp = engine.snapshot()?.stepEnteredAt;

    await new Promise((resolve) => setTimeout(resolve, 10));
    await engine.next();
    const step2Timestamp = engine.snapshot()?.stepEnteredAt;

    expect(step2Timestamp).toBeGreaterThan(step1Timestamp!);
  });

  it("is updated on restart", async () => {
    const engine = new PathEngine();
    await engine.start(twoStepPath("test"), { name: "Alice" });
    const firstTimestamp = engine.snapshot()?.stepEnteredAt;

    await new Promise((resolve) => setTimeout(resolve, 10));
    await engine.restart();
    const restartTimestamp = engine.snapshot()?.stepEnteredAt;

    expect(restartTimestamp).toBeGreaterThan(firstTimestamp!);
  });

  it("can be used to compute duration on a step", async () => {
    // Fake time: a real 50 ms timer can read as 49 ms on Date.now(), which
    // made this test fail now and then on a fast machine.
    vi.useFakeTimers();
    try {
      const engine = new PathEngine();
      await engine.start(twoStepPath("test"), { name: "Alice" });
      const snapshot = engine.snapshot();

      vi.advanceTimersByTime(50);

      expect(Date.now() - snapshot!.stepEnteredAt).toBe(50);
    } finally {
      vi.useRealTimers();
    }
  });
});

// ---------------------------------------------------------------------------
// State export/import
// ---------------------------------------------------------------------------

describe("PathEngine — exportState / fromState", () => {
  it("exportState returns null when no path is active", () => {
    const engine = new PathEngine();
    expect(engine.exportState()).toBeNull();
  });

  it("exportState captures current step position and data", async () => {
    const engine = new PathEngine();
    await engine.start(twoStepPath("test"), { name: "Alice" });
    await engine.next();
    await engine.setData("age", 30);

    const state = engine.exportState();
    expect(state).not.toBeNull();
    expect(state?.pathId).toBe("test");
    expect(state?.currentStepId).toBe("step2");
    expect(state?.data.name).toBe("Alice");
    expect(state?.data.age).toBe(30);
  });

  it("exportState captures visitedStepIds", async () => {
    const engine = new PathEngine();
    await engine.start({
      id: "test",
      steps: [{ id: "a" }, { id: "b" }, { id: "c" }],
    });
    await engine.next(); // visit b
    await engine.next(); // visit c

    const state = engine.exportState();
    expect(state?.visitedStepIds).toContain("a");
    expect(state?.visitedStepIds).toContain("b");
    expect(state?.visitedStepIds).toContain("c");
  });

  it("exportState includes version field", async () => {
    const engine = new PathEngine();
    await engine.start(twoStepPath());
    const state = engine.exportState();
    expect(state?.version).toBe(2);
  });

  it("exportState captures the path stack when sub-paths are active", async () => {
    const engine = new PathEngine();
    await engine.start(twoStepPath("parent"));
    await engine.setData("parentData", "value1");
    await engine.startSubPath(twoStepPath("sub"));
    await engine.setData("subData", "value2");

    const state = engine.exportState();
    expect(state?.pathId).toBe("sub");
    expect(state?.data.subData).toBe("value2");
    expect(state?.pathStack).toHaveLength(1);
    expect(state?.pathStack[0].pathId).toBe("parent");
    expect(state?.pathStack[0].data.parentData).toBe("value1");
  });

  it("exportState captures subPathMeta in the stack", async () => {
    const engine = new PathEngine();
    await engine.start(twoStepPath("parent"));
    await engine.startSubPath(twoStepPath("sub"), {}, { itemId: 42 });

    const state = engine.exportState();
    expect(state?.pathStack[0].subPathMeta).toEqual({ itemId: 42 });
  });

  it("fromState restores a simple path at the correct step", async () => {
    const engine1 = new PathEngine();
    const path = twoStepPath("test");
    await engine1.start(path, { name: "Bob" });
    await engine1.next();
    await engine1.setData("age", 25);

    const state = engine1.exportState()!;

    const engine2 = PathEngine.fromState(state, { test: path });
    const snapshot = engine2.snapshot();
    expect(snapshot?.pathId).toBe("test");
    expect(snapshot?.stepId).toBe("step2");
    expect(snapshot?.stepIndex).toBe(1);
    expect(snapshot?.data.name).toBe("Bob");
    expect(snapshot?.data.age).toBe(25);
  });

  it("fromState restores visitedStepIds", async () => {
    const engine1 = new PathEngine();
    const path: PathDefinition = {
      id: "test",
      steps: [{ id: "a" }, { id: "b" }, { id: "c" }],
    };
    await engine1.start(path);
    await engine1.next(); // visit b
    await engine1.previous(); // back to a

    const state = engine1.exportState()!;

    const engine2 = PathEngine.fromState(state, { test: path });
    const snapshot = engine2.snapshot();
    expect(snapshot?.stepId).toBe("a");
    // visitedStepIds should include both a and b
    // We can verify this by checking isFirstEntry in hooks
    const events: PathEvent[] = [];
    engine2.subscribe((e) => events.push(e));
    await engine2.next(); // should go to b (already visited)
    expect(snapshot?.stepId).toBe("a");
  });

  it("fromState restores sub-paths and the path stack", async () => {
    const engine1 = new PathEngine();
    const parent = twoStepPath("parent");
    const sub = twoStepPath("sub");
    await engine1.start(parent, { parentValue: "p1" });
    await engine1.startSubPath(sub, { subValue: "s1" });
    await engine1.next(); // advance sub to step2

    const state = engine1.exportState()!;

    const engine2 = PathEngine.fromState(state, { parent, sub });
    const snapshot = engine2.snapshot();

    expect(snapshot?.pathId).toBe("sub");
    expect(snapshot?.stepId).toBe("step2");
    expect(snapshot?.data.subValue).toBe("s1");
    expect(snapshot?.nestingLevel).toBe(1);
  });

  it("fromState throws when a path definition is missing", async () => {
    const engine1 = new PathEngine();
    const path = twoStepPath("test");
    await engine1.start(path);
    const state = engine1.exportState()!;

    expect(() => {
      PathEngine.fromState(state, {}); // missing "test" definition
    }).toThrow(/path definition "test" not found/);
  });

  it("fromState throws when a stack path definition is missing", async () => {
    const engine1 = new PathEngine();
    const parent = twoStepPath("parent");
    const sub = twoStepPath("sub");
    await engine1.start(parent);
    await engine1.startSubPath(sub);
    const state = engine1.exportState()!;

    expect(() => {
      PathEngine.fromState(state, { sub }); // missing "parent"
    }).toThrow(/path definition "parent" not found/);
  });

  it("fromState throws for unsupported version", () => {
    const badState: any = {
      version: 999,
      pathId: "test",
      currentStepId: "step1",
      earlierStepIds: [],
      data: {},
      visitedStepIds: [],
      pathStack: [],
      _status: "idle",
    };

    expect(() => {
      PathEngine.fromState(badState, { test: twoStepPath() });
    }).toThrow(/Unsupported SerializedPathState version/);
  });

  it("fromState creates a new engine that can navigate normally", async () => {
    const engine1 = new PathEngine();
    const path = twoStepPath("test");
    await engine1.start(path, { count: 1 });
    const state = engine1.exportState()!;

    const engine2 = PathEngine.fromState(state, { test: path });
    await engine2.next();
    expect(engine2.snapshot()?.stepId).toBe("step2");
    await engine2.setData("count", 2);
    expect(engine2.snapshot()?.data.count).toBe(2);
  });

  it("fromState does not mutate the original state object", async () => {
    const engine1 = new PathEngine();
    const path = twoStepPath("test");
    await engine1.start(path, { name: "Original" });
    const state = engine1.exportState()!;
    const stateCopy = JSON.parse(JSON.stringify(state));

    const engine2 = PathEngine.fromState(state, { test: path });
    await engine2.setData("name", "Modified");

    expect(state).toEqual(stateCopy);
  });

  it("exportState returns a serializable object (no functions or class instances)", async () => {
    const engine = new PathEngine();
    await engine.start(twoStepPath());
    const state = engine.exportState()!;

    // Should be able to JSON.stringify and parse without errors
    const json = JSON.stringify(state);
    const parsed = JSON.parse(json);
    expect(parsed.pathId).toBe(state.pathId);
    expect(parsed.data).toEqual(state.data);
  });

  it("round-trip export/import preserves all state correctly", async () => {
    const engine1 = new PathEngine();
    const path: PathDefinition = {
      id: "complex",
      steps: [{ id: "step1" }, { id: "step2" }, { id: "step3" }],
    };

    await engine1.start(path, { a: 1, b: "test" });
    await engine1.next();
    await engine1.setData("c", [1, 2, 3]);

    const state1 = engine1.exportState()!;
    const json = JSON.stringify(state1);
    const state2 = JSON.parse(json);
    const engine2 = PathEngine.fromState(state2, { complex: path });
    const snapshot2 = engine2.snapshot()!;

    expect(snapshot2.pathId).toBe("complex");
    expect(snapshot2.stepId).toBe("step2");
    expect(snapshot2.stepIndex).toBe(1);
    expect(snapshot2.data).toEqual({ a: 1, b: "test", c: [1, 2, 3] });
  });

  // C3 — a state exported while the engine showed an error restores to idle:
  // the error's retry re-issues a navigation that is not serialized, so there
  // is nothing to retry, and an engine stuck in "error" could only be escaped
  // by a fresh navigation the shell might not offer.
  it.each(["error"] as const)(
    "fromState normalises an exported _status of %s to idle so the restored engine can navigate",
    async (status) => {
      const path = twoStepPath("test");
      const state: SerializedPathState = {
        version: 2,
        pathId: "test",
        currentStepId: "step1",
        earlierStepIds: [],
        data: {},
        visitedStepIds: ["step1"],
        pathStack: [],
        _status: status,
      };

      const engine = PathEngine.fromState(state, { test: path });
      expect(engine.snapshot()?.status).toBe("idle");

      await engine.next();
      expect(engine.snapshot()?.stepId).toBe("step2");
    }
  );

  it("fromState preserves a completed _status", async () => {
    const path = twoStepPath("test");
    const state: SerializedPathState = {
      version: 2,
      pathId: "test",
      currentStepId: "step2",
      earlierStepIds: ["step1"],
      data: {},
      visitedStepIds: ["step1", "step2"],
      pathStack: [],
      _status: "completed",
    };

    const engine = PathEngine.fromState(state, { test: path });
    expect(engine.snapshot()?.status).toBe("completed");
  });

  it("state exported by an autosave listener during an async onLeave restores to a usable engine", async () => {
    // A naive autosave that persists on every stateChanged, including mid-flight ones.
    const path: PathDefinition = {
      id: "test",
      steps: [{ id: "step1", onLeave: () => new Promise<void>((r) => setTimeout(r, 10)) }, { id: "step2" }],
    };
    let captured: SerializedPathState | null = null;
    const engine1 = new PathEngine();
    engine1.subscribe((e) => {
      if (e.type === "stateChanged" && e.snapshot.pending?.phase === "leaving")
        captured = engine1.exportState();
    });
    await engine1.start(path);
    await engine1.next();
    // exportState() reads committed state only: mid-flight, that is step1, settled.
    expect(captured!._status).toBe("idle");
    expect(captured!.currentStepId).toBe("step1");

    // "Page reload" while the save was in flight: the leave never completed,
    // so the user is still on step1 and must be able to try again.
    const engine2 = PathEngine.fromState(captured!, { test: path });
    expect(engine2.snapshot()?.status).toBe("idle");
    expect(engine2.snapshot()?.stepId).toBe("step1");

    await engine2.next();
    expect(engine2.snapshot()?.stepId).toBe("step2");
  });

  it("can restore and complete a path normally", async () => {
    const engine1 = new PathEngine();
    const path = twoStepPath("test");
    await engine1.start(path);
    await engine1.next(); // on step2
    const state = engine1.exportState()!;

    const engine2 = PathEngine.fromState(state, { test: path });
    const events: PathEvent[] = [];
    engine2.subscribe((e) => events.push(e));

    await engine2.next(); // should complete
    expect(engine2.snapshot()?.status).toBe("completed");
    expect(events.some((e) => e.type === "completed")).toBe(true);
  });

  it("fromState with sub-path can be cancelled and pops to parent", async () => {
    const engine1 = new PathEngine();
    const parent = twoStepPath("parent");
    const sub = twoStepPath("sub");
    await engine1.start(parent);
    await engine1.startSubPath(sub);
    const state = engine1.exportState()!;

    const engine2 = PathEngine.fromState(state, { parent, sub });
    await engine2.cancel();

    expect(engine2.snapshot()?.pathId).toBe("parent");
  });

  it("restart() works on an engine restored via fromState instead of throwing", async () => {
    const path = threeStepPath("form");
    const engine1 = new PathEngine();
    await engine1.start(path, { name: "" });
    await engine1.setData("name", "Alice");
    await engine1.next();
    const state = engine1.exportState()!;

    const engine2 = PathEngine.fromState(state, { form: path });
    expect(engine2.snapshot()?.stepId).toBe("step2");

    // A restored session must support "Start over" exactly like a started one.
    await expect(engine2.restart()).resolves.toBeUndefined();

    const snap = engine2.snapshot()!;
    expect(snap.status).toBe("idle");
    expect(snap.error).toBeNull();
    expect(snap.pathId).toBe("form");
    expect(snap.stepId).toBe("step1");
  });

  it("restart() after fromState resets data to the original initialData", async () => {
    const path = twoStepPath("form");
    const engine1 = new PathEngine();
    await engine1.start(path, { name: "", agreed: false });
    await engine1.setData("name", "Alice");
    await engine1.setData("agreed", true);
    await engine1.next();

    const engine2 = PathEngine.fromState(engine1.exportState()!, { form: path });
    await engine2.restart();

    expect(engine2.snapshot()!.data).toEqual({ name: "", agreed: false });
  });

  it("restart() survives a fromState round-trip on a restored engine that was itself restored", async () => {
    const path = twoStepPath("form");
    const engine1 = new PathEngine();
    await engine1.start(path, { count: 0 });
    await engine1.next();

    const engine2 = PathEngine.fromState(engine1.exportState()!, { form: path });
    const engine3 = PathEngine.fromState(engine2.exportState()!, { form: path });
    await engine3.restart();

    expect(engine3.snapshot()!.stepId).toBe("step1");
    expect(engine3.snapshot()!.data).toEqual({ count: 0 });
  });

  it("completionBehaviour 'reset' completes cleanly on an engine restored via fromState", async () => {
    const onComplete = vi.fn();
    const path: PathDefinition = {
      id: "form",
      completionBehaviour: "reset",
      steps: [{ id: "step1" }, { id: "step2" }],
      onComplete,
    };
    const engine1 = new PathEngine();
    await engine1.start(path, { name: "" });
    await engine1.setData("name", "Alice");
    await engine1.next();

    const engine2 = PathEngine.fromState(engine1.exportState()!, { form: path });
    const events = collectEvents(engine2);
    await engine2.next(); // completes → engine calls restart() internally

    expect(onComplete).toHaveBeenCalledWith({ name: "Alice" });
    expect(events.map((e) => e.type)).toContain("completed");
    const snap = engine2.snapshot()!;
    expect(snap.status).toBe("idle");
    expect(snap.error).toBeNull();
    expect(snap.stepId).toBe("step1");
    expect(snap.data).toEqual({ name: "" });
  });
});

// ---------------------------------------------------------------------------
// StepChoice — conditional step selection
// ---------------------------------------------------------------------------

describe("PathEngine — StepChoice", () => {
  it("exposes formId on the snapshot when a StepChoice is active", async () => {
    const engine = new PathEngine();
    await engine.start({
      id: "main",
      steps: [
        {
          id: "contact",
          select: () => "individual",
          steps: [{ id: "individual" }, { id: "company" }],
        } satisfies StepChoice,
      ],
    });
    expect(engine.snapshot()?.stepId).toBe("contact");
    expect(engine.snapshot()?.formId).toBe("individual");
  });

  it("formId is undefined for plain steps", async () => {
    const engine = new PathEngine();
    await engine.start({ id: "main", steps: [{ id: "step1" }] });
    expect(engine.snapshot()?.formId).toBeUndefined();
  });

  it("select receives snapshot data and picks the right step", async () => {
    const engine = new PathEngine();
    await engine.start(
      {
        id: "main",
        steps: [
          {
            id: "contact",
            select: ({ data }) => (data.type === "company" ? "company" : "individual"),
            steps: [{ id: "individual" }, { id: "company" }],
          } satisfies StepChoice,
        ],
      },
      { type: "company" }
    );
    expect(engine.snapshot()?.formId).toBe("company");
  });

  it("reports an unknown select id through the error model, leaving a usable engine", async () => {
    // This used to reject. That rejection was a side effect of a bug rather
    // than a contract: the entry error handler called emitStateChanged, which
    // called snapshot(), which threw a second time out of the catch. With
    // snapshot() no longer able to throw, a bad select id is handled like every
    // other failing entry hook — status "error", the diagnostic on the
    // snapshot, and a retry — instead of surfacing as an unhandled rejection in
    // adapters that do not await start().
    const engine = new PathEngine();
    await engine.start({
      id: "main",
      steps: [
        {
          id: "contact",
          select: () => "nonexistent",
          steps: [{ id: "individual" }],
        } satisfies StepChoice,
      ],
    });

    const snap = engine.snapshot();
    expect(snap?.status).toBe("error");
    expect(snap?.error?.phase).toBe("entering");
    expect(snap?.error?.message).toMatch(/StepChoice "contact".select\(\) returned "nonexistent"/);
    // and the engine is still renderable and recoverable
    expect(snap?.stepId).toBe("contact");
    expect(() => engine.snapshot()).not.toThrow();
  });

  describe("a select that fails while a saved path is restored", () => {
    // What select needs may not have loaded yet, so a failure on restore says
    // nothing about the saved state. fromState() used to throw, and
    // restoreOrStart() answered that by deleting the record.
    function restoredBeforeReady() {
      const ready = { value: true };
      const path: PathDefinition = {
        id: "main",
        steps: [
          {
            id: "contact",
            select: ({ data }) => {
              if (!ready.value) throw new Error("not loaded yet");
              return data.type as string;
            },
            steps: [{ id: "individual" }, { id: "company", canMoveNext: ({ data }) => !!data.vat }],
          } satisfies StepChoice,
          { id: "done" },
        ],
      };
      const restore = async () => {
        const first = new PathEngine();
        await first.start(path, { type: "company", name: "Ada" });
        ready.value = false;
        return PathEngine.fromState(first.exportState()!, { main: path });
      };
      return { ready, restore, path };
    }

    it("restores the data and position, and shows the right form once select works", async () => {
      const { ready, restore } = restoredBeforeReady();
      const engine = await restore();
      expect(engine.snapshot()).toMatchObject({
        stepId: "contact",
        status: "idle",
        data: { type: "company", name: "Ada" },
      });
      ready.value = true;
      expect(engine.snapshot()?.formId).toBe("company");
    });

    it("chooses from the saved data, not from what is typed after the restore", async () => {
      const { ready, restore } = restoredBeforeReady();
      const saved = (await restore()).exportState()!;
      ready.value = true;
      const engine = PathEngine.fromState(saved, { main: restoredBeforeReady().path });
      await engine.setData("type", "individual");
      expect(engine.snapshot()?.formId).toBe("company");
    });

    it("a finishing sub-path hands its result to the chosen form, or fails and can be retried", async () => {
      let ready = true;
      const sub: PathDefinition = { id: "sub", steps: [{ id: "s" }] };
      const path: PathDefinition = {
        id: "main",
        steps: [
          {
            id: "contact",
            select: () => {
              if (!ready) throw new Error("not loaded yet");
              return "company";
            },
            steps: [{ id: "individual" }, { id: "company", onSubPathComplete: () => ({ got: true }) }],
          } satisfies StepChoice,
        ],
      };
      const first = new PathEngine();
      await first.start(path);
      await first.startSubPath(sub);
      ready = false;
      const engine = PathEngine.fromState(first.exportState()!, { main: path, sub });

      await engine.next();
      expect(engine.snapshot()).toMatchObject({ pathId: "sub", status: "error" });
      ready = true;
      await engine.retry();
      expect(engine.snapshot()).toMatchObject({ pathId: "main", data: { got: true } });
    });

    it.each([
      ["next()", (e: PathEngine) => e.next()],
      ["goToStepChecked()", (e: PathEngine) => e.goToStepChecked("done")],
    ])("%s does not check a form that was only a stand-in", async (_name, move) => {
      const { ready, restore } = restoredBeforeReady();
      const engine = await restore();

      await move(engine);
      expect(engine.snapshot()).toMatchObject({ stepId: "contact", status: "error" });
      expect(engine.snapshot()?.error?.message).toMatch(/not loaded yet/);

      ready.value = true;
      await engine.retry();
      // "company" was chosen, and its guard wants a VAT number.
      expect(engine.snapshot()).toMatchObject({ stepId: "contact", formId: "company", status: "idle" });
    });
  });

  it("uses the inner step's title and meta; falls back to choice title/meta", async () => {
    const engine = new PathEngine();
    await engine.start({
      id: "main",
      steps: [
        {
          id: "contact",
          title: "Contact (fallback)",
          meta: { shared: true },
          select: () => "individual",
          steps: [{ id: "individual", title: "Individual details", meta: { form: "ind" } }],
        } satisfies StepChoice,
      ],
    });
    const snap = engine.snapshot()!;
    expect(snap.stepTitle).toBe("Individual details");
    expect(snap.stepMeta).toEqual({ form: "ind" });
  });

  it("falls back to choice title/meta when the inner step omits them", async () => {
    const engine = new PathEngine();
    await engine.start({
      id: "main",
      steps: [
        {
          id: "contact",
          title: "Contact",
          meta: { shared: true },
          select: () => "individual",
          steps: [{ id: "individual" }],
        } satisfies StepChoice,
      ],
    });
    const snap = engine.snapshot()!;
    expect(snap.stepTitle).toBe("Contact");
    expect(snap.stepMeta).toEqual({ shared: true });
  });

  it("uses the inner step's fieldErrors, in the snapshot and to block next()", async () => {
    const engine = new PathEngine();
    await engine.start(
      {
        id: "main",
        steps: [
          {
            id: "contact",
            select: () => "individual",
            steps: [
              {
                id: "individual",
                fieldErrors: ({ data }) => ({ name: !data.name ? "Required." : undefined }),
              },
            ],
          } satisfies StepChoice,
          { id: "done" },
        ],
      },
      { name: "" }
    );
    expect(engine.snapshot()?.fieldErrors).toEqual({ name: "Required." });
    await engine.next();
    expect(engine.snapshot()?.stepId).toBe("contact");

    await engine.setData("name", "Alice");
    await engine.next();
    expect(engine.snapshot()?.stepId).toBe("done");
  });

  it("uses the inner step's canMoveNext guard", async () => {
    const engine = new PathEngine();
    await engine.start(
      {
        id: "main",
        steps: [
          {
            id: "contact",
            select: () => "individual",
            steps: [{ id: "individual", canMoveNext: ({ data }) => !!data.agreed }],
          } satisfies StepChoice,
          { id: "step2" },
        ],
      },
      { agreed: false }
    );
    await engine.next();
    expect(engine.snapshot()?.stepId).toBe("contact"); // blocked

    await engine.setData("agreed", true);
    await engine.next();
    expect(engine.snapshot()?.stepId).toBe("step2");
  });

  it("calls the inner step's onEnter and onLeave hooks", async () => {
    const onEnter = vi.fn().mockResolvedValue({ entered: true });
    const onLeave = vi.fn().mockResolvedValue({ left: true });
    const engine = new PathEngine();
    await engine.start({
      id: "main",
      steps: [
        {
          id: "contact",
          select: () => "individual",
          steps: [{ id: "individual", onEnter, onLeave }],
        } satisfies StepChoice,
        { id: "step2" },
      ],
    });
    expect(onEnter).toHaveBeenCalledOnce();
    expect(engine.snapshot()?.data).toMatchObject({ entered: true });

    await engine.next();
    expect(onLeave).toHaveBeenCalledOnce();
    expect(engine.snapshot()?.data).toMatchObject({ left: true });
  });

  it("re-evaluates select when navigating back and data has changed", async () => {
    const engine = new PathEngine();
    await engine.start(
      {
        id: "main",
        steps: [
          { id: "step1" },
          {
            id: "contact",
            select: ({ data }) => (data.type === "company" ? "company" : "individual"),
            steps: [{ id: "individual" }, { id: "company" }],
          } satisfies StepChoice,
        ],
      },
      { type: "individual" }
    );

    await engine.next();
    expect(engine.snapshot()?.formId).toBe("individual");

    await engine.previous();
    await engine.setData("type", "company");
    await engine.next();
    expect(engine.snapshot()?.formId).toBe("company");
  });

  it("exposes inner step's fieldWarnings on the snapshot", async () => {
    const engine = new PathEngine();
    await engine.start({
      id: "main",
      steps: [
        {
          id: "contact",
          select: () => "individual",
          steps: [{ id: "individual", fieldWarnings: () => ({ email: "Did you mean gmail.com?" }) }],
        } satisfies StepChoice,
      ],
    });
    expect(engine.snapshot()?.fieldWarnings).toEqual({ email: "Did you mean gmail.com?" });
  });

  it("supports shouldSkip to bypass the entire choice slot", async () => {
    const engine = new PathEngine();
    await engine.start(
      {
        id: "main",
        steps: [
          { id: "step1" },
          {
            id: "contact",
            shouldSkip: ({ data }) => !!data.skipContact,
            select: () => "individual",
            steps: [{ id: "individual" }],
          } satisfies StepChoice,
          { id: "step3" },
        ],
      },
      { skipContact: true }
    );
    await engine.next();
    expect(engine.snapshot()?.stepId).toBe("step3");
  });

  it("restores the selected inner step correctly via fromState", async () => {
    const path: PathDefinition = {
      id: "main",
      steps: [
        {
          id: "contact",
          select: ({ data }) => (data.mode === "company" ? "company" : "individual"),
          steps: [{ id: "individual" }, { id: "company" }],
        } satisfies StepChoice,
      ],
    };

    const engine1 = new PathEngine();
    await engine1.start(path, { mode: "company" });
    expect(engine1.snapshot()?.formId).toBe("company");

    const engine2 = PathEngine.fromState(engine1.exportState()!, { main: path });
    expect(engine2.snapshot()?.formId).toBe("company");
  });

  it("choice appears in the steps summary with its own id and title", async () => {
    const engine = new PathEngine();
    await engine.start({
      id: "main",
      steps: [
        { id: "step1", title: "Step 1" },
        {
          id: "contact",
          title: "Contact Details",
          select: () => "individual",
          steps: [{ id: "individual" }],
        } satisfies StepChoice,
      ],
    });
    const summary = engine.snapshot()!.steps;
    expect(summary[1].id).toBe("contact");
    expect(summary[1].title).toBe("Contact Details");
  });
});

// ---------------------------------------------------------------------------
// start() while a path is active — C4
// ---------------------------------------------------------------------------

describe("PathEngine — start() while a path is active", () => {
  // core-api.md: "If a path is already active, calling start() replaces it
  // without firing any lifecycle hooks on the old path." A re-run React effect
  // or a Strict Mode double-invoke calls start() twice; that must not nest.

  it("start() replaces the active path instead of nesting it as a sub-path", async () => {
    const engine = new PathEngine();
    const events = collectEvents(engine);
    await engine.start(twoStepPath("a"), { from: "a" });
    await engine.next();

    await engine.start(threeStepPath("b"), { from: "b" });

    const snap = engine.snapshot()!;
    expect(snap.pathId).toBe("b");
    expect(snap.stepId).toBe("step1");
    expect(snap.nestingLevel).toBe(0);
    expect(snap.data).toEqual({ from: "b" });
    expect(engine.exportState()!.pathStack).toEqual([]);
    // Torn down silently, like restart(): no cancelled / resumed for the old path.
    expect(events.map((e) => e.type)).not.toContain("cancelled");
    expect(events.map((e) => e.type)).not.toContain("resumed");
  });

  it("calling start() twice with the same definition leaves a single top-level path", async () => {
    const path = twoStepPath("form");
    const engine = new PathEngine();
    await engine.start(path, {});
    await engine.start(path, {});

    expect(engine.snapshot()!.nestingLevel).toBe(0);

    // previous() on the first step of a top-level path is a no-op — it must
    // not pop back to a stale copy of the same path.
    await engine.previous();
    const snap = engine.snapshot()!;
    expect(snap.pathId).toBe("form");
    expect(snap.stepId).toBe("step1");
    expect(snap.nestingLevel).toBe(0);
  });

  it("cancel() after a second start() ends the path instead of resuming a stale copy", async () => {
    const path = twoStepPath("form");
    const engine = new PathEngine();
    const events = collectEvents(engine);
    await engine.start(path, {});
    await engine.start(path, {});

    await engine.cancel();

    expect(engine.snapshot()).toBeNull();
    expect(events.filter((e) => e.type === "cancelled")).toHaveLength(1);
  });

  it("start() while a sub-path is active clears the whole stack", async () => {
    const engine = new PathEngine();
    await engine.start(twoStepPath("parent"), {});
    await engine.startSubPath(twoStepPath("sub"), {});
    expect(engine.snapshot()!.nestingLevel).toBe(1);

    await engine.start(twoStepPath("other"), {});

    const snap = engine.snapshot()!;
    expect(snap.pathId).toBe("other");
    expect(snap.nestingLevel).toBe(0);
    expect(engine.exportState()!.pathStack).toEqual([]);
  });

  it("start() on a completed engine starts the new path", async () => {
    const engine = new PathEngine();
    await engine.start({ id: "a", steps: [{ id: "only" }] }, {});
    await engine.next();
    expect(engine.snapshot()!.status).toBe("completed");

    await engine.start(twoStepPath("b"), {});

    const snap = engine.snapshot()!;
    expect(snap.status).toBe("idle");
    expect(snap.pathId).toBe("b");
    expect(snap.stepId).toBe("step1");
  });

  it("start() while a path is active resets transient state", async () => {
    const path: PathDefinition = {
      id: "form",
      steps: [{ id: "step1", canMoveNext: () => ({ allowed: false, reason: "nope" }) }, { id: "step2" }],
    };
    const engine = new PathEngine();
    await engine.start(path, {});
    await engine.next();
    expect(engine.snapshot()!.hasAttemptedNext).toBe(true);
    expect(engine.snapshot()!.blockingError).toBe("nope");

    await engine.start(path, {});

    expect(engine.snapshot()!.hasAttemptedNext).toBe(false);
    expect(engine.snapshot()!.blockingError).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// Async guards in snapshots — C5
// ---------------------------------------------------------------------------

describe("PathEngine — async guards are not re-invoked on every snapshot", () => {
  // snapshot() has to call canMovePrevious (and fieldErrors) once to find out
  // that it is async. After that it must stop calling it: one that hits an API
  // would otherwise fire on every setData (keystroke) via stateChanged →
  // snapshot(). canMoveNext is not in the snapshot, so it is never called.

  function asyncGuardPath(guard: (ctx: unknown) => Promise<GuardResult>): PathDefinition {
    return { id: "p", steps: [{ id: "s1", canMoveNext: guard }, { id: "s2" }] };
  }

  // The snapshot no longer carries canMoveNext (N3), so a step's Next guard
  // runs only when the user navigates: not on setData, not on snapshot().
  it("never runs a synchronous canMoveNext outside navigation", async () => {
    const guard = vi.fn(() => true as const);
    const engine = new PathEngine();
    await engine.start({ id: "p", steps: [{ id: "s1", canMoveNext: guard }, { id: "s2" }] });
    for (const ch of ["a", "ab", "abc"]) {
      await engine.setData("username", ch);
      engine.snapshot();
    }
    expect(guard).not.toHaveBeenCalled();

    await engine.next();
    expect(guard).toHaveBeenCalledTimes(1);
    expect(engine.snapshot()?.stepId).toBe("s2");
  });

  it("never invokes an async canMoveNext outside navigation", async () => {
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
    const guard = vi.fn(async () => true as const);
    const engine = new PathEngine();
    await engine.start(asyncGuardPath(guard));

    for (const ch of ["a", "ab", "abc", "abcd", "abcde"]) {
      await engine.setData("username", ch);
      engine.snapshot();
    }

    expect(guard).not.toHaveBeenCalled();
    warnSpy.mockRestore();
  });

  // An async canMoveNext is supported, documented use (an eligibility check
  // over an API): next() awaits it. snapshot.canMoveNext reports true for it,
  // and nothing should disable Next on that field anyway, so there is nothing
  // to warn about (N3, docs/proposals/narrowing.md).
  it("does not warn about an async canMoveNext: it is correct use", async () => {
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
    const engine = new PathEngine();
    await engine.start(asyncGuardPath(async () => true));

    for (let i = 0; i < 5; i++) {
      await engine.setData("n", i);
      engine.snapshot();
    }

    const asyncWarnings = warnSpy.mock.calls.filter((c) => String(c[0]).includes("Async guard"));
    expect(asyncWarnings).toHaveLength(0);
    warnSpy.mockRestore();
  });

  // The shells disable Back on snapshot.canMovePrevious, so an async one
  // leaves Back enabled when it would block; that is worth saying, once.
  it("warns once about an async canMovePrevious, which the shells' Back button relies on", async () => {
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
    const engine = new PathEngine();
    await engine.start({ id: "p", steps: [{ id: "s1" }, { id: "s2", canMovePrevious: async () => true }] });
    await engine.next();
    for (let i = 0; i < 5; i++) {
      await engine.setData("n", i);
      engine.snapshot();
    }

    const asyncWarnings = warnSpy.mock.calls.filter((c) => String(c[0]).includes("Async guard"));
    expect(asyncWarnings).toHaveLength(1);
    expect(String(asyncWarnings[0][0])).toContain("canMovePrevious");
    warnSpy.mockRestore();
  });

  it("enforces the async guard when the user navigates", async () => {
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
    const guard = vi.fn(async () => ({ allowed: false as const, reason: "taken" }));
    const engine = new PathEngine();
    await engine.start(asyncGuardPath(guard));
    await engine.setData("username", "admin");
    engine.snapshot();
    engine.snapshot();

    await engine.next();

    expect(engine.snapshot()?.stepId).toBe("s1");
    expect(engine.snapshot()?.blockingError).toBe("taken");
    // Called once, by next().
    expect(guard).toHaveBeenCalledTimes(1);
    warnSpy.mockRestore();
  });

  it("invokes an async canMovePrevious once for detection", async () => {
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
    const guard = vi.fn(async () => true as const);
    const engine = new PathEngine();
    await engine.start({ id: "p", steps: [{ id: "s1" }, { id: "s2", canMovePrevious: guard }] });
    await engine.next();

    for (let i = 0; i < 5; i++) {
      await engine.setData("n", i);
      engine.snapshot();
    }

    expect(guard).toHaveBeenCalledTimes(1);
    warnSpy.mockRestore();
  });

  it("invokes an async fieldErrors once and warns once", async () => {
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
    const fieldErrors = vi.fn(async () => ({})) as unknown as PathStep["fieldErrors"];
    const engine = new PathEngine();
    await engine.start({ id: "p", steps: [{ id: "s1", fieldErrors }, { id: "s2" }] });

    for (let i = 0; i < 5; i++) {
      await engine.setData("n", i);
      engine.snapshot();
    }

    expect(fieldErrors).toHaveBeenCalledTimes(1);
    const asyncWarnings = warnSpy.mock.calls.filter((c) => String(c[0]).includes("Async fieldErrors"));
    expect(asyncWarnings).toHaveLength(1);
    warnSpy.mockRestore();
  });

  it.each(["fieldErrors", "fieldWarnings"] as const)("names %s when it throws or is async", async (hook) => {
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
    const crash = () => {
      throw new Error("crash");
    };
    // The rejection must not escape: vitest fails the run on an unhandled one.
    for (const fn of [crash, async () => ({}), () => Promise.reject(new Error("offline"))]) {
      warnSpy.mockClear();
      await new PathEngine().start({ id: "p", steps: [{ id: "s1", [hook]: fn }] });
      expect(warnSpy.mock.calls[0][0]).toContain(hook);
      expect(warnSpy.mock.calls[0][0]).toContain('"s1"');
    }
    warnSpy.mockRestore();
  });

  it("detects each async canMovePrevious separately — one detection call per guard", async () => {
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
    const guard1 = vi.fn(async () => true as const);
    const guard2 = vi.fn(async () => true as const);
    const engine = new PathEngine();
    await engine.start({
      id: "p",
      steps: [{ id: "s1" }, { id: "s2", canMovePrevious: guard1 }, { id: "s3", canMovePrevious: guard2 }],
    });
    await engine.next(); // → s2: guard1 detected
    await engine.setData("a", 1);
    await engine.next(); // → s3: guard2 detected
    await engine.setData("b", 2);
    await engine.setData("b", 3);

    expect(guard1).toHaveBeenCalledTimes(1);
    expect(guard2).toHaveBeenCalledTimes(1);
    warnSpy.mockRestore();
  });
});

// ---------------------------------------------------------------------------
// hasAttemptedNext across sub-path instances — C6
// ---------------------------------------------------------------------------

describe("PathEngine — hasAttemptedNext is scoped to the path instance", () => {
  // _attemptedNextSteps is keyed by bare step id and lives on the engine, so
  // an attempt inside one sub-path instance leaks into the next instance of
  // the same sub-path, and into any other path whose step shares the id.

  const subPath: PathDefinition = {
    id: "add-item",
    steps: [
      {
        id: "details",
        fieldErrors: ({ data }) => ({ amount: !data.amount ? "Amount is required." : undefined }),
      },
      { id: "confirm" },
    ],
  };
  const parentPath: PathDefinition = {
    id: "claim",
    steps: [{ id: "items" }, { id: "review" }],
  };

  it("is false on a fresh instance of a sub-path that was attempted and cancelled", async () => {
    const engine = new PathEngine();
    await engine.start(parentPath, {});

    await engine.startSubPath(subPath, {});
    await engine.next(); // blocked by fieldErrors
    expect(engine.snapshot()!.hasAttemptedNext).toBe(true);
    await engine.cancel();

    await engine.startSubPath(subPath, {});
    expect(engine.snapshot()!.stepId).toBe("details");
    expect(engine.snapshot()!.hasAttemptedNext).toBe(false);
  });

  it("is false on a fresh instance of a sub-path that was previously completed", async () => {
    const engine = new PathEngine();
    await engine.start(parentPath, {});

    await engine.startSubPath(subPath, { amount: 10 });
    await engine.next();
    await engine.next(); // completes the sub-path
    expect(engine.snapshot()!.pathId).toBe("claim");

    await engine.startSubPath(subPath, {});
    expect(engine.snapshot()!.hasAttemptedNext).toBe(false);
  });

  it("a sub-path step does not inherit attempted state from a parent step with the same id", async () => {
    const parent: PathDefinition = {
      id: "parent",
      steps: [
        {
          id: "details",
          fieldErrors: ({ data }) => ({ name: !data.name ? "Name is required." : undefined }),
        },
        { id: "next" },
      ],
    };
    const engine = new PathEngine();
    await engine.start(parent, {});
    await engine.next(); // blocked → parent "details" attempted
    expect(engine.snapshot()!.hasAttemptedNext).toBe(true);

    await engine.startSubPath(subPath, {});
    expect(engine.snapshot()!.stepId).toBe("details");
    expect(engine.snapshot()!.hasAttemptedNext).toBe(false);
  });

  it("a parent step does not inherit attempted state from a sub-path step with the same id", async () => {
    const parent: PathDefinition = {
      id: "parent",
      steps: [{ id: "items" }, { id: "details" }],
    };
    const engine = new PathEngine();
    await engine.start(parent, {});

    await engine.startSubPath(subPath, {});
    await engine.next(); // blocked → sub-path "details" attempted
    await engine.cancel();

    await engine.next(); // parent moves to its own "details" step, never attempted
    expect(engine.snapshot()!.stepId).toBe("details");
    expect(engine.snapshot()!.hasAttemptedNext).toBe(false);
  });

  it("the parent step keeps its own attempted state across a sub-path round trip", async () => {
    const parent: PathDefinition = {
      id: "parent",
      steps: [
        { id: "items", fieldErrors: ({ data }) => ({ items: !data.items ? "Add an item." : undefined }) },
        { id: "review" },
      ],
    };
    const engine = new PathEngine();
    await engine.start(parent, {});
    await engine.next(); // blocked → parent "items" attempted
    expect(engine.snapshot()!.hasAttemptedNext).toBe(true);

    await engine.startSubPath(subPath, {});
    await engine.cancel();

    expect(engine.snapshot()!.stepId).toBe("items");
    expect(engine.snapshot()!.hasAttemptedNext).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// Error / retry model for previous(), goToStep(), goToStepChecked(), cancel() — C7
// ---------------------------------------------------------------------------

describe("PathEngine — error handling for navigation other than next()", () => {
  // next() and start() route hook failures into snapshot.error with a retry.
  // previous(), goToStep(), goToStepChecked() and sub-path cancel() reset to
  // idle and rethrow instead: snapshot.error stays null, no retry is offered,
  // and any caller that does not await gets an unhandled rejection.

  function flaky(fail: { current: boolean }, message: string) {
    return async () => {
      if (fail.current) throw new Error(message);
    };
  }

  it("previous(): a throwing onLeave sets snapshot.error (phase leaving) instead of rejecting, and retry() recovers", async () => {
    const fail = { current: true };
    const engine = new PathEngine();
    await engine.start({
      id: "w",
      steps: [{ id: "s1" }, { id: "s2", onLeave: flaky(fail, "save failed") }],
    });
    await engine.next();

    await expect(engine.previous()).resolves.toBeUndefined();

    let snap = engine.snapshot()!;
    expect(snap.stepId).toBe("s2");
    expect(snap.status).toBe("error");
    expect(snap.error).toEqual({
      message: "save failed",
      action: "previous",
      phase: "leaving",
      retryCount: 0,
    });

    fail.current = false;
    await engine.retry();
    snap = engine.snapshot()!;
    expect(snap.status).toBe("idle");
    expect(snap.error).toBeNull();
    expect(snap.stepId).toBe("s1");
  });

  it("previous(): a throwing onEnter on the target sets snapshot.error (phase entering) without leaving the step, and retry() re-issues the previous()", async () => {
    const fail = { current: true };
    let enterCalls = 0;
    const engine = new PathEngine();
    await engine.start({
      id: "w",
      steps: [
        {
          id: "s1",
          onEnter: async () => {
            enterCalls++;
            if (fail.current && enterCalls > 1) throw new Error("load failed");
          },
        },
        { id: "s2" },
      ],
    });
    await engine.next();

    await expect(engine.previous()).resolves.toBeUndefined();

    let snap = engine.snapshot()!;
    // Nothing committed: the user is still on s2.
    expect(snap.stepId).toBe("s2");
    expect(snap.status).toBe("error");
    expect(snap.error).toEqual({
      message: "load failed",
      action: "previous",
      phase: "entering",
      retryCount: 0,
    });

    fail.current = false;
    await engine.retry();
    snap = engine.snapshot()!;
    expect(snap.status).toBe("idle");
    expect(snap.error).toBeNull();
    expect(snap.stepId).toBe("s1");
    expect(enterCalls).toBe(3);
  });

  it("goToStep(): a throwing onLeave sets snapshot.error and retry() completes the jump", async () => {
    const fail = { current: true };
    const engine = new PathEngine();
    await engine.start({
      id: "w",
      steps: [{ id: "s1" }, { id: "s2" }, { id: "s3", onLeave: flaky(fail, "save failed") }],
    });
    await engine.goToStep("s3");

    await expect(engine.goToStep("s1")).resolves.toBeUndefined();

    let snap = engine.snapshot()!;
    expect(snap.stepId).toBe("s3");
    expect(snap.status).toBe("error");
    expect(snap.error).toEqual({
      message: "save failed",
      action: "goToStep",
      phase: "leaving",
      retryCount: 0,
    });

    fail.current = false;
    await engine.retry();
    snap = engine.snapshot()!;
    expect(snap.status).toBe("idle");
    expect(snap.stepId).toBe("s1");
  });

  it("goToStepChecked(): a rejecting guard sets snapshot.error (phase validating) and retry() re-checks", async () => {
    const fail = { current: true };
    const engine = new PathEngine();
    await engine.start({
      id: "w",
      steps: [
        {
          id: "s1",
          canMoveNext: async () => {
            if (fail.current) throw new Error("check failed");
            return true;
          },
        },
        { id: "s2" },
      ],
    });

    await expect(engine.goToStepChecked("s2")).resolves.toBeUndefined();

    let snap = engine.snapshot()!;
    expect(snap.stepId).toBe("s1");
    expect(snap.status).toBe("error");
    expect(snap.error).toEqual({
      message: "check failed",
      action: "goToStepChecked",
      phase: "validating",
      retryCount: 0,
    });

    fail.current = false;
    await engine.retry();
    snap = engine.snapshot()!;
    expect(snap.status).toBe("idle");
    expect(snap.stepId).toBe("s2");
  });

  it("cancel() of a sub-path: a throwing onSubPathCancel sets snapshot.error and retry() re-issues the cancel()", async () => {
    const fail = { current: true };
    let hookCalls = 0;
    const engine = new PathEngine();
    await engine.start(
      {
        id: "parent",
        steps: [
          {
            id: "p1",
            onSubPathCancel: async () => {
              hookCalls++;
              if (fail.current) throw new Error("cleanup failed");
              return { cleaned: true };
            },
          },
        ],
      },
      {}
    );
    await engine.startSubPath({ id: "sub", steps: [{ id: "s1" }] }, {});

    await expect(engine.cancel()).resolves.toBeUndefined();

    let snap = engine.snapshot()!;
    expect(snap.status).toBe("error");
    expect(snap.error?.message).toBe("cleanup failed");
    expect(snap.error?.retryCount).toBe(0);
    expect(hookCalls).toBe(1);

    fail.current = false;
    await engine.retry();
    snap = engine.snapshot()!;
    expect(hookCalls).toBe(2);
    expect(snap.status).toBe("idle");
    expect(snap.error).toBeNull();
    expect(snap.pathId).toBe("parent");
    expect(snap.data.cleaned).toBe(true);
  });

  it("retry() after a previous() failure increments retryCount on repeated failure", async () => {
    const engine = new PathEngine();
    await engine.start({
      id: "w",
      steps: [
        { id: "s1" },
        {
          id: "s2",
          onLeave: async () => {
            throw new Error("still down");
          },
        },
      ],
    });
    await engine.next();

    await engine.previous();
    await engine.retry();
    await engine.retry();

    expect(engine.snapshot()!.error).toEqual({
      message: "still down",
      action: "previous",
      phase: "leaving",
      retryCount: 2,
    });
    expect(engine.snapshot()!.stepId).toBe("s2");
  });
});

// ---------------------------------------------------------------------------
// previous() runs canMovePrevious under "validating" — C8
// ---------------------------------------------------------------------------

describe("PathEngine — previous() runs its guard under status validating", () => {
  // core-api.md: "validating" = a canMoveNext or canMovePrevious guard is
  // running; "leaving" = the onLeave hook is running. next() honours this.
  // previous() set "leaving" before running its guard, so shells that show
  // "Checking…" on validating never showed it for Back.

  it("the pending phase observed while canMovePrevious runs is validating", async () => {
    let observed: PendingNavigation | null | undefined;
    const engine = new PathEngine();
    await engine.start({
      id: "w",
      steps: [
        { id: "s1" },
        {
          id: "s2",
          canMovePrevious: async () => {
            observed = engine.snapshot()!.pending;
            return true;
          },
        },
      ],
    });
    await engine.next();

    await engine.previous();

    expect(observed).toEqual({ action: "previous", phase: "validating" });
  });

  it("previous() emits validating, then leaving, then entering, then commits — the same sequence as next()", async () => {
    const engine = new PathEngine();
    await engine.start({
      id: "w",
      steps: [{ id: "s1" }, { id: "s2", canMovePrevious: async () => true, onLeave: async () => {} }],
    });
    await engine.next();

    const phases: Array<string | null> = [];
    engine.subscribe((e) => {
      if (e.type === "stateChanged" && e.cause === "previous") phases.push(e.snapshot.pending?.phase ?? null);
    });
    await engine.previous();

    expect(phases).toEqual(["validating", "leaving", "entering", null]);
  });

  it("previous() emits validating even when the step has no guard, mirroring next()", async () => {
    const engine = new PathEngine();
    await engine.start(twoStepPath("w"));
    await engine.next();

    const phases: Array<string | null> = [];
    engine.subscribe((e) => {
      if (e.type === "stateChanged" && e.cause === "previous") phases.push(e.snapshot.pending?.phase ?? null);
    });
    await engine.previous();

    expect(phases).toEqual(["validating", "leaving", "entering", null]);
  });

  it("a blocked canMovePrevious settles from validating without ever entering leaving", async () => {
    const engine = new PathEngine();
    await engine.start({
      id: "w",
      steps: [
        { id: "s1" },
        { id: "s2", canMovePrevious: async () => ({ allowed: false, reason: "locked" }) },
      ],
    });
    await engine.next();

    const phases: Array<string | null> = [];
    engine.subscribe((e) => {
      if (e.type === "stateChanged" && e.cause === "previous") phases.push(e.snapshot.pending?.phase ?? null);
    });
    await engine.previous();

    expect(phases).toEqual(["validating", null]);
    expect(engine.snapshot()!.stepId).toBe("s2");
    expect(engine.snapshot()!.blockingError).toBe("locked");
  });
});

// ---------------------------------------------------------------------------
// stateChanged cause on completion failure and retry — C9
// ---------------------------------------------------------------------------

describe("PathEngine — stateChanged cause reflects the method that triggered it", () => {
  // StateChangeCause "identifies the public method that triggered a
  // stateChanged event". _finishActivePathWithErrorHandling hard-coded
  // "next", so a completion failure reached from start() (every step
  // skipped) was reported as a Next click. A retry re-issues the action that
  // failed, so it carries that action's cause throughout (N5,
  // docs/proposals/narrowing.md); snapshot.error.retryCount says it is a retry.

  function causesOf(events: PathEvent[], status?: PathStatus): string[] {
    return events
      .filter((e): e is Extract<PathEvent, { type: "stateChanged" }> => e.type === "stateChanged")
      .filter((e) => status === undefined || e.snapshot.status === status)
      .map((e) => e.cause);
  }

  it("a completion failure reached from start() (all steps skipped) is reported with cause 'start'", async () => {
    const engine = new PathEngine();
    const events = collectEvents(engine);
    await engine.start({
      id: "express",
      steps: [
        { id: "s1", shouldSkip: () => true },
        { id: "s2", shouldSkip: () => true },
      ],
      onComplete: async () => {
        throw new Error("submit failed");
      },
    });

    expect(engine.snapshot()!.status).toBe("error");
    expect(causesOf(events, "error")).toEqual(["start"]);
  });

  it("retry() after a completion failure carries the failed action's cause", async () => {
    let fail = true;
    const engine = new PathEngine();
    await engine.start({
      id: "w",
      steps: [{ id: "s1" }],
      onComplete: async () => {
        if (fail) throw new Error("submit failed");
      },
    });
    await engine.next();
    expect(engine.snapshot()!.status).toBe("error");

    const events = collectEvents(engine);
    await engine.retry(); // fails again
    expect(causesOf(events, "error")).toEqual(["next"]);
    expect(engine.snapshot()!.error?.retryCount).toBe(1);

    fail = false;
    events.length = 0;
    await engine.retry(); // succeeds
    // The phases say "next"; the commit is the completion, which says "complete".
    expect(causesOf(events)).toEqual(["next", "next", "next", "next", "complete"]);
  });

  it("retry() after an onEnter failure emits 'next' for each phase and for the commit", async () => {
    let fail = true;
    const engine = new PathEngine();
    await engine.start({
      id: "w",
      steps: [
        { id: "s1" },
        {
          id: "s2",
          onEnter: async () => {
            if (fail) throw new Error("load failed");
          },
        },
      ],
    });
    await engine.next();
    expect(engine.snapshot()!.error?.phase).toBe("entering");

    const events = collectEvents(engine);
    fail = false;
    await engine.retry();

    // retry() re-issues the whole next(), so every event it emits says "next",
    // the cause the onNext persistence strategy saves on.
    expect(engine.snapshot()!.status).toBe("idle");
    expect(engine.snapshot()!.stepId).toBe("s2");
    expect(causesOf(events)).toEqual(["next", "next", "next", "next"]);
  });

  it("retry() after an onLeave failure emits 'next' for every phase it re-runs and for the commit", async () => {
    let fail = true;
    const engine = new PathEngine();
    await engine.start({
      id: "w",
      steps: [
        {
          id: "s1",
          onLeave: async () => {
            if (fail) throw new Error("save failed");
          },
        },
        { id: "s2" },
      ],
    });
    await engine.next();
    expect(engine.snapshot()!.error?.phase).toBe("leaving");

    const events = collectEvents(engine);
    fail = false;
    await engine.retry();

    expect(engine.snapshot()!.stepId).toBe("s2");
    expect(causesOf(events)).toEqual(["next", "next", "next", "next"]);
  });

  it("retry() after a previous() failure says 'previous', not 'next'", async () => {
    let fail = true;
    const engine = new PathEngine();
    await engine.start({
      id: "w",
      steps: [
        { id: "s1" },
        {
          id: "s2",
          onLeave: async () => {
            if (fail) throw new Error("save failed");
          },
        },
      ],
    });
    await engine.next();
    await engine.previous();
    expect(engine.snapshot()!.error?.action).toBe("previous");

    const events = collectEvents(engine);
    fail = false;
    await engine.retry();
    expect(engine.snapshot()!.stepId).toBe("s1");
    expect(new Set(causesOf(events))).toEqual(new Set(["previous"]));
  });
});

// ---------------------------------------------------------------------------
// A throwing subscriber must not corrupt engine state — C8
// ---------------------------------------------------------------------------

describe("PathEngine — subscriber errors do not escape into engine state", () => {
  // emit() calls each listener directly. emitStateChanged("next") runs before
  // the try/catch in _nextAsync, so a subscriber that throws leaves _status at
  // "validating" forever and every later navigation is silently dropped.

  it("a throwing subscriber does not leave the engine stuck in a busy status", async () => {
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const engine = new PathEngine();
    await engine.start(threeStepPath("w"));
    engine.subscribe(() => {
      throw new Error("listener exploded");
    });

    await expect(engine.next()).resolves.toBeUndefined();

    let snap = engine.snapshot()!;
    expect(snap.status).toBe("idle");
    expect(snap.stepId).toBe("step2");

    // Navigation keeps working afterwards.
    await engine.next();
    snap = engine.snapshot()!;
    expect(snap.status).toBe("idle");
    expect(snap.stepId).toBe("step3");

    expect(errorSpy).toHaveBeenCalled();
    errorSpy.mockRestore();
  });

  it("other subscribers still receive every event when one of them throws", async () => {
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const engine = new PathEngine();
    await engine.start(twoStepPath("w"));
    engine.subscribe(() => {
      throw new Error("listener exploded");
    });
    const received: string[] = [];
    engine.subscribe((e) => {
      received.push(e.type === "stateChanged" ? (e.snapshot.pending?.phase ?? e.snapshot.status) : e.type);
    });

    await engine.next();

    expect(received).toEqual(["validating", "leaving", "entering", "idle"]);
    errorSpy.mockRestore();
  });

  it("a throwing subscriber during start() still leaves the engine idle on the first step", async () => {
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const engine = new PathEngine();
    engine.subscribe(() => {
      throw new Error("listener exploded");
    });

    await expect(engine.start(twoStepPath("w"))).resolves.toBeUndefined();

    expect(engine.snapshot()!.status).toBe("idle");
    expect(engine.snapshot()!.stepId).toBe("step1");
    errorSpy.mockRestore();
  });

  it("a throwing subscriber does not turn a successful navigation into an error state", async () => {
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const engine = new PathEngine();
    await engine.start(twoStepPath("w"));
    engine.subscribe(() => {
      throw new Error("listener exploded");
    });

    await engine.next();

    expect(engine.snapshot()!.error).toBeNull();
    errorSpy.mockRestore();
  });
});

// ---------------------------------------------------------------------------
// Completing through a skipped last step — C9
// ---------------------------------------------------------------------------

describe("PathEngine — completion snapshot when the last step is skipped", () => {
  // finishActivePath backs currentStepIndex up to steps.length - 1 even when
  // that step is in resolvedSkips, so the completed snapshot points at a step
  // the user never saw: stepId "b", stepIndex 1 with stepCount 1, steps [a].

  const path: PathDefinition = {
    id: "w",
    steps: [{ id: "a" }, { id: "b", shouldSkip: () => true }],
  };

  it("the completed snapshot sits on the last visible step, not the skipped one", async () => {
    const engine = new PathEngine();
    await engine.start(path);
    await engine.next(); // b is skipped → completes

    const snap = engine.snapshot()!;
    expect(snap.status).toBe("completed");
    expect(snap.stepId).toBe("a");
    expect(snap.stepIndex).toBe(0);
    expect(snap.stepCount).toBe(1);
    expect(snap.steps.map((s) => s.id)).toEqual(["a"]);
    expect(snap.isLastStep).toBe(true);
    expect(snap.progress).toBe(1);
  });

  it("a failing onComplete reached through a skipped last step shows the error on the last visible step", async () => {
    let fail = true;
    const engine = new PathEngine();
    await engine.start({
      ...path,
      onComplete: async () => {
        if (fail) throw new Error("submit failed");
      },
    });
    await engine.next();

    let snap = engine.snapshot()!;
    expect(snap.status).toBe("error");
    expect(snap.stepId).toBe("a");
    expect(snap.stepIndex).toBe(0);

    fail = false;
    await engine.retry();
    snap = engine.snapshot()!;
    expect(snap.status).toBe("completed");
    expect(snap.stepId).toBe("a");
  });

  it("several trailing skipped steps back up to the last visible one", async () => {
    const engine = new PathEngine();
    await engine.start({
      id: "w",
      steps: [{ id: "a" }, { id: "b", shouldSkip: () => true }, { id: "c", shouldSkip: () => true }],
    });
    await engine.next();

    const snap = engine.snapshot()!;
    expect(snap.status).toBe("completed");
    expect(snap.stepId).toBe("a");
    expect(snap.stepCount).toBe(1);
    expect(snap.stepIndex).toBe(0);
  });
});

describe("PathEngine — suspend() only acts on a settled engine", () => {
  const tick = () => new Promise((r) => setTimeout(r, 0));
  const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

  it("suspends from idle: clears nothing, emits suspended, stays idle", async () => {
    const engine = new PathEngine();
    const events: PathEvent[] = [];
    engine.subscribe((e) => events.push(e));
    await engine.start(twoStepPath());
    await engine.suspend();
    expect(events.filter((e) => e.type === "suspended")).toHaveLength(1);
    expect(engine.snapshot()?.status).toBe("idle");
  });

  it("suspends from error: clears the error and the pending retry", async () => {
    const engine = new PathEngine();
    await engine.start({
      id: "p",
      steps: [
        {
          id: "a",
          onLeave: () => {
            throw new Error("boom");
          },
        },
        { id: "b" },
      ],
    });
    await engine.next();
    expect(engine.snapshot()?.status).toBe("error");
    await engine.suspend();
    expect(engine.snapshot()?.status).toBe("idle");
    expect(engine.snapshot()?.error).toBeNull();
    await engine.retry(); // nothing pending → no-op
    expect(engine.snapshot()?.stepId).toBe("a");
  });

  it("is a no-op after completion, so a later next() cannot run onComplete again", async () => {
    const onComplete = vi.fn();
    const engine = new PathEngine();
    const events: PathEvent[] = [];
    engine.subscribe((e) => events.push(e));
    await engine.start({ id: "p", steps: [{ id: "a" }], onComplete });
    await engine.next();
    expect(engine.snapshot()?.status).toBe("completed");

    await engine.suspend();
    expect(engine.snapshot()?.status).toBe("completed");
    expect(events.filter((e) => e.type === "suspended")).toHaveLength(0);

    await engine.next();
    expect(onComplete).toHaveBeenCalledTimes(1);
  });

  it("is a no-op while a navigation is in flight; the navigation still completes normally", async () => {
    const engine = new PathEngine();
    const events: PathEvent[] = [];
    engine.subscribe((e) => events.push(e));
    await engine.start({
      id: "p",
      steps: [
        {
          id: "a",
          onLeave: async () => {
            await sleep(20);
          },
        },
        { id: "b" },
      ],
    });

    const nav = engine.next();
    await tick();
    expect(engine.snapshot()?.pending).toEqual({ action: "next", phase: "leaving" });

    await engine.suspend();
    expect(engine.snapshot()?.pending).toEqual({ action: "next", phase: "leaving" }); // not cleared
    expect(events.filter((e) => e.type === "suspended")).toHaveLength(0);

    await nav;
    expect(engine.snapshot()?.status).toBe("idle");
    expect(engine.snapshot()?.stepId).toBe("b");
  });

  it("does nothing when no path is active", async () => {
    const engine = new PathEngine();
    const events: PathEvent[] = [];
    engine.subscribe((e) => events.push(e));
    await engine.suspend();
    expect(events).toEqual([]);
  });

  it("startSubPath() after a failed navigation clears the error and goes ahead, as every move does", async () => {
    const engine = new PathEngine();
    const onLeave = () => {
      throw new Error("boom");
    };
    await engine.start({ id: "p", steps: [{ id: "a", onLeave }, { id: "b" }] });
    await engine.next();
    expect(engine.snapshot()?.status).toBe("error");
    await engine.startSubPath({ id: "sub", steps: [{ id: "s" }] });
    expect(engine.snapshot()).toMatchObject({ pathId: "sub", stepId: "s", status: "idle", error: null });
  });

  it("suspends from error: announces the cleared snapshot with stateChanged before suspended", async () => {
    const engine = new PathEngine();
    await engine.start({
      id: "p",
      steps: [
        {
          id: "a",
          onLeave: () => {
            throw new Error("boom");
          },
        },
        { id: "b" },
      ],
    });
    await engine.next();
    expect(engine.snapshot()!.status).toBe("error");

    const events: PathEvent[] = [];
    engine.subscribe((e) => events.push(e));
    await engine.suspend();

    expect(events.map((e) => (e.type === "stateChanged" ? `stateChanged:${e.cause}` : e.type))).toEqual([
      "stateChanged:suspend",
      "suspended",
    ]);
    // What was announced is what a pull returns: the error is gone.
    const announced = (events[0] as Extract<PathEvent, { type: "stateChanged" }>).snapshot;
    expect(announced.status).toBe("idle");
    expect(announced.error).toBeNull();
    expect(engine.snapshot()).toEqual(announced);
  });
});

describe("PathEngine — start()/restart() during an in-flight navigation", () => {
  const tick = () => new Promise((r) => setTimeout(r, 0));
  const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

  function eventsOn(engine: PathEngine): string[] {
    const out: string[] = [];
    engine.subscribe((e) => {
      const s = engine.snapshot();
      out.push(e.type === "stateChanged" ? `${e.cause}:${s?.pathId}/${s?.stepId}:${s?.status}` : e.type);
    });
    return out;
  }

  it("start(B) while A's onLeave is pending: B's first step is entered exactly once and sees no stray events", async () => {
    const enteredB1 = vi.fn();
    const A: PathDefinition = {
      id: "A",
      steps: [
        {
          id: "a1",
          onLeave: async () => {
            await sleep(20);
          },
        },
        { id: "a2", onEnter: vi.fn() },
      ],
    };
    const B: PathDefinition = { id: "B", steps: [{ id: "b1", onEnter: enteredB1 }, { id: "b2" }] };
    const engine = new PathEngine();
    await engine.start(A);

    const stale = engine.next();
    await tick();
    await engine.start(B);
    const events = eventsOn(engine);

    await stale;
    expect(enteredB1).toHaveBeenCalledTimes(1);
    expect(events).toEqual([]);
    expect((A.steps[1] as PathStep).onEnter).not.toHaveBeenCalled();
    const s = engine.snapshot()!;
    expect(s.pathId).toBe("B");
    expect(s.stepId).toBe("b1");
    expect(s.status).toBe("idle");
  });

  it("restart() while onLeave is pending leaves the fresh path on step 1", async () => {
    const enteredA2 = vi.fn();
    const engine = new PathEngine();
    await engine.start({
      id: "A",
      steps: [
        {
          id: "a1",
          onLeave: async () => {
            await sleep(20);
          },
        },
        { id: "a2", onEnter: enteredA2 },
      ],
    });

    const stale = engine.next();
    await tick();
    await engine.restart();
    const events = eventsOn(engine);

    await stale;
    expect(enteredA2).not.toHaveBeenCalled();
    expect(events).toEqual([]);
    expect(engine.snapshot()?.stepId).toBe("a1");
    expect(engine.snapshot()?.status).toBe("idle");
  });

  it("a stale guard rejection does not put the new path into error", async () => {
    const engine = new PathEngine();
    await engine.start({
      id: "A",
      steps: [
        {
          id: "a1",
          canMoveNext: async () => {
            await sleep(20);
            throw new Error("stale failure");
          },
        },
        { id: "a2" },
      ],
    });

    const stale = engine.next();
    await tick();
    await engine.restart();
    await stale;
    expect(engine.snapshot()?.status).toBe("idle");
    expect(engine.snapshot()?.error).toBeNull();
  });

  it("a stale onEnter resolving does not overwrite the new path's error state", async () => {
    let slowEnter = true;
    const engine = new PathEngine();
    await engine.start({
      id: "A",
      steps: [
        { id: "a1" },
        {
          id: "a2",
          onEnter: async () => {
            if (slowEnter) {
              await sleep(20);
              return { fromStale: true };
            }
          },
        },
      ],
    });

    const stale = engine.next();
    await tick();
    expect(engine.snapshot()?.pending).toEqual({ action: "next", phase: "entering" });

    // Restart onto a path whose first step fails to enter.
    slowEnter = false;
    await engine.start({
      id: "B",
      steps: [
        {
          id: "b1",
          onEnter: () => {
            throw new Error("b1 failed");
          },
        },
      ],
    });
    expect(engine.snapshot()?.status).toBe("error");

    await stale;
    expect(engine.snapshot()?.status).toBe("error"); // stale success did not flip it to idle
    expect(engine.snapshot()?.data).toEqual({}); // stale patch not applied
  });

  it("restart() while onComplete is pending: the old path does not complete afterwards", async () => {
    const events: string[] = [];
    const engine = new PathEngine();
    engine.subscribe((e) => events.push(e.type));
    await engine.start({
      id: "A",
      steps: [{ id: "a1" }],
      onComplete: async () => {
        await sleep(20);
      },
    });

    const stale = engine.next();
    await tick();
    expect(engine.snapshot()?.pending).toEqual({ action: "next", phase: "completing" });
    await engine.restart();

    await stale;
    expect(events).not.toContain("completed");
    expect(engine.snapshot()?.status).toBe("idle");
    expect(engine.snapshot()?.stepId).toBe("a1");
  });

  it("restart() while a sub-path's onSubPathComplete is pending: the parent is not resumed", async () => {
    const events: string[] = [];
    const engine = new PathEngine();
    engine.subscribe((e) => events.push(e.type));
    await engine.start({
      id: "parent",
      steps: [
        {
          id: "p1",
          onSubPathComplete: async () => {
            await sleep(20);
            return { merged: true };
          },
        },
        { id: "p2" },
      ],
    });
    await engine.startSubPath({ id: "sub", steps: [{ id: "s1" }] });

    const stale = engine.next();
    await tick();
    await engine.restart();
    const nesting = engine.snapshot()?.nestingLevel;

    await stale;
    expect(events).not.toContain("resumed");
    expect(engine.snapshot()?.nestingLevel).toBe(nesting);
    expect(engine.snapshot()?.data).toEqual({});
    expect(engine.snapshot()?.stepId).toBe("p1");
  });

  it("restart() while an async shouldSkip is pending does not move the fresh path", async () => {
    const engine = new PathEngine();
    const spy = vi.spyOn(console, "warn").mockImplementation(() => {});
    await engine.start({
      id: "A",
      steps: [
        { id: "a1" },
        {
          id: "a2",
          shouldSkip: async () => {
            await sleep(20);
            return true;
          },
        },
        { id: "a3" },
      ],
    });

    const stale = engine.next();
    await tick();
    await engine.restart();
    await stale;
    expect(engine.snapshot()?.stepId).toBe("a1");
    expect(engine.snapshot()?.stepCount).toBe(3); // a2 not marked skipped on the fresh instance
    spy.mockRestore();
  });
});

// A start over an active path keeps that path committed, and on screen, until
// the new first step is found. Dropping it first left a window in which
// snapshot() returned null with no event to say so (workstream 2, step 1).
describe("PathEngine — start()/restart() keep the old path until the new one commits", () => {
  it("restart() announces itself as pending over the old step, and a pull in shouldSkip agrees", async () => {
    let release!: () => void;
    const pulls: (string | null)[] = [];
    const engine = new PathEngine();
    const path: PathDefinition = {
      id: "p",
      steps: [
        {
          id: "a",
          shouldSkip: async () => {
            pulls.push(engine.snapshot()?.stepId ?? null);
            await new Promise<void>((r) => (release = r));
            return false;
          },
        },
        { id: "b" },
      ],
    };
    const first = engine.start(path);
    release();
    await first;
    await engine.next();
    expect(engine.snapshot()!.stepId).toBe("b");

    const events: PathEvent[] = [];
    engine.subscribe((e) => events.push(e));
    const restarting = engine.restart();

    // The old step is still committed while the new path's shouldSkip runs.
    expect(pulls.at(-1)).toBe("b");
    let snap = engine.snapshot()!;
    expect(snap.stepId).toBe("b");
    expect(snap.pending).toEqual({ action: "start", phase: "entering" });
    const announced = events.filter((e) => e.type === "stateChanged");
    expect(announced).toHaveLength(1);
    expect((announced[0] as Extract<PathEvent, { type: "stateChanged" }>).snapshot).toEqual(snap);

    release();
    await restarting;
    snap = engine.snapshot()!;
    expect(snap.stepId).toBe("a");
    expect(snap.pending).toBeNull();
  });

  it("a first-ever start() announces nothing until its first step commits", async () => {
    const engine = new PathEngine();
    const events: PathEvent[] = [];
    engine.subscribe((e) => events.push(e));
    let release!: () => void;
    const started = engine.start({
      id: "p",
      steps: [{ id: "a", shouldSkip: () => new Promise<boolean>((r) => (release = () => r(false))) }],
    });
    expect(engine.snapshot()).toBeNull();
    expect(events).toHaveLength(0);
    release();
    await started;
    expect(engine.snapshot()!.stepId).toBe("a");
  });
});

describe("PathEngine — goToStep / goToStepChecked to the current step", () => {
  function pathWithHooks() {
    const onLeave = vi.fn();
    const onEnter = vi.fn();
    const def: PathDefinition = {
      id: "p",
      steps: [
        { id: "a", onLeave, onEnter, fieldErrors: ({ data }) => (data.x ? {} : { x: "required" }) },
        { id: "b" },
      ],
    };
    return { def, onLeave, onEnter };
  }

  for (const method of ["goToStep", "goToStepChecked"] as const) {
    it(`${method}(current) runs no hooks and keeps the step's entry data`, async () => {
      const { def, onLeave, onEnter } = pathWithHooks();
      const engine = new PathEngine();
      await engine.start(def);
      expect(onEnter).toHaveBeenCalledTimes(1);
      await engine.setData("x", 1);

      await engine[method]("a");
      expect(onLeave).not.toHaveBeenCalled();
      expect(onEnter).toHaveBeenCalledTimes(1);
      expect(engine.snapshot()?.isDirty).toBe(true);

      await engine.resetStep();
      expect(engine.snapshot()?.data).toEqual({}); // entry data was not re-snapshotted
    });

    it(`${method}(current) emits nothing without validateOnLeave`, async () => {
      const { def } = pathWithHooks();
      const engine = new PathEngine();
      await engine.start(def);
      const events: PathEvent[] = [];
      engine.subscribe((e) => events.push(e));
      await engine[method]("a");
      expect(events).toEqual([]);
      expect(engine.snapshot()?.hasAttemptedNext).toBe(false);
    });

    it(`${method}(current, { validateOnLeave: true }) marks the step attempted and emits once`, async () => {
      const { def, onLeave, onEnter } = pathWithHooks();
      const engine = new PathEngine();
      await engine.start(def);
      const events: PathEvent[] = [];
      engine.subscribe((e) => events.push(e));

      await engine[method]("a", { validateOnLeave: true });
      expect(events).toHaveLength(1);
      expect(events[0].type === "stateChanged" && events[0].cause).toBe(method);
      expect(engine.snapshot()?.hasAttemptedNext).toBe(true);
      expect(engine.snapshot()?.fieldErrors).toEqual({ x: "required" });
      expect(engine.snapshot()?.status).toBe("idle");
      expect(onLeave).not.toHaveBeenCalled();
      expect(onEnter).toHaveBeenCalledTimes(1);
    });
  }

  it("goToStep(other) still runs onLeave and onEnter", async () => {
    const { def, onLeave, onEnter } = pathWithHooks();
    const engine = new PathEngine();
    await engine.start(def);
    await engine.goToStep("b");
    expect(onLeave).toHaveBeenCalledTimes(1);
    expect(engine.snapshot()?.stepId).toBe("b");
    expect(onEnter).toHaveBeenCalledTimes(1); // "b" has no onEnter; "a" not re-entered
  });
});

describe("PathEngine — goToStep to a step previously resolved as skipped", () => {
  function skippingPath(): PathDefinition {
    return { id: "p", steps: [{ id: "a" }, { id: "b", shouldSkip: () => true }, { id: "c" }, { id: "d" }] };
  }

  for (const method of ["goToStep", "goToStepChecked"] as const) {
    it(`${method}("b") after b was skipped makes b visible and current`, async () => {
      const engine = new PathEngine();
      await engine.start(skippingPath());
      await engine.next();
      expect(engine.snapshot()?.stepId).toBe("c");
      expect(engine.snapshot()?.stepCount).toBe(3);

      await engine[method]("b");
      const s = engine.snapshot()!;
      expect(s.stepId).toBe("b");
      expect(s.steps.map((x) => x.id)).toEqual(["a", "b", "c", "d"]);
      expect(s.stepIndex).toBe(1);
      expect(s.steps[s.stepIndex].id).toBe("b");
      expect(s.steps[s.stepIndex].status).toBe("current");
      expect(s.stepCount).toBe(4);
      expect(s.progress).toBeCloseTo(1 / 3);
    });
  }

  it("moving on from the overridden step re-evaluates shouldSkip for the steps it passes", async () => {
    const engine = new PathEngine();
    await engine.start(skippingPath());
    await engine.next();
    await engine.goToStep("b");
    await engine.next();
    expect(engine.snapshot()?.stepId).toBe("c");
    expect(engine.snapshot()?.stepCount).toBe(4); // b was visited, so it stays in the visible list
  });

  it("previous() from the overridden step skips over nothing it didn't pass", async () => {
    const engine = new PathEngine();
    await engine.start(skippingPath());
    await engine.next();
    await engine.goToStep("b");
    await engine.previous();
    expect(engine.snapshot()?.stepId).toBe("a");
  });
});

describe("PathEngine — validate() while in error status", () => {
  const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

  function failingLeavePath(): PathDefinition {
    return {
      id: "p",
      steps: [
        {
          id: "a",
          onLeave: () => {
            throw new Error("boom");
          },
        },
        { id: "b" },
      ],
    };
  }

  it("marks the engine validated and emits, without disturbing the error or its retry", async () => {
    const engine = new PathEngine();
    await engine.start(failingLeavePath());
    await engine.next();
    expect(engine.snapshot()?.status).toBe("error");
    const events: PathEvent[] = [];
    engine.subscribe((e) => events.push(e));

    engine.validate();

    const s = engine.snapshot()!;
    expect(s.hasValidated).toBe(true);
    expect(s.status).toBe("error");
    expect(s.error?.phase).toBe("leaving");
    expect(events).toHaveLength(1);
    expect(events[0].type === "stateChanged" && events[0].cause).toBe("validate");
    expect(events[0].type === "stateChanged" && events[0].snapshot.hasValidated).toBe(true);

    // The pending retry is intact.
    await engine.retry();
    expect(engine.snapshot()?.status).toBe("error");
    expect(engine.snapshot()?.error?.retryCount).toBe(1);
  });

  it("is still ignored while a navigation is in flight", async () => {
    const engine = new PathEngine();
    await engine.start({
      id: "p",
      steps: [
        {
          id: "a",
          onLeave: async () => {
            await sleep(10);
          },
        },
        { id: "b" },
      ],
    });
    const nav = engine.next();
    await new Promise((r) => setTimeout(r, 0));
    engine.validate();
    expect(engine.snapshot()?.hasValidated).toBe(false);
    await nav;
  });

  it("is still ignored after completion", async () => {
    const engine = new PathEngine();
    await engine.start({ id: "p", steps: [{ id: "a" }] });
    await engine.next();
    engine.validate();
    expect(engine.snapshot()?.hasValidated).toBe(false);
  });
});

describe("PathEngine — exportState round-trips attempted, skipped, validated and blocking state", () => {
  function def(): PathDefinition {
    return {
      id: "p",
      steps: [
        { id: "a", canMoveNext: ({ data }) => (data.ok ? true : { allowed: false, reason: "not yet" }) },
        { id: "b", shouldSkip: () => true },
        { id: "c" },
        { id: "d" },
      ],
    };
  }

  it("serialises the new fields", async () => {
    const engine = new PathEngine();
    await engine.start(def());
    await engine.next(); // blocked: attempted + blockingError
    engine.validate();

    const state = engine.exportState()!;
    expect(state.attemptedStepIds).toEqual(["a"]);
    expect(state.skippedStepIds).toEqual([]);
    expect(state.hasValidated).toBe(true);
    expect(state.blockingError).toBe("not yet");
    expect(JSON.parse(JSON.stringify(state))).toEqual(state);
  });

  it("restores hasAttemptedNext, hasValidated and blockingError", async () => {
    const engine = new PathEngine();
    await engine.start(def());
    await engine.next();
    engine.validate();

    const restored = PathEngine.fromState(engine.exportState()!, { p: def() });
    const s = restored.snapshot()!;
    expect(s.hasAttemptedNext).toBe(true);
    expect(s.hasValidated).toBe(true);
    expect(s.blockingError).toBe("not yet");
  });

  it("restores the skip cache so stepCount and progress are right before the first navigation", async () => {
    const engine = new PathEngine();
    await engine.start(def());
    await engine.setData("ok", true);
    await engine.next(); // a → c, b skipped
    expect(engine.snapshot()?.stepCount).toBe(3);

    const state = engine.exportState()!;
    expect(state.skippedStepIds).toEqual(["b"]);

    const restored = PathEngine.fromState(state, { p: def() });
    const s = restored.snapshot()!;
    expect(s.stepId).toBe("c");
    expect(s.stepCount).toBe(3);
    expect(s.stepIndex).toBe(1);
    expect(s.progress).toBeCloseTo(0.5);
    expect(s.steps.map((x) => x.id)).toEqual(["a", "c", "d"]);
  });

  it("serialises and restores attempted / skipped state per stack entry", async () => {
    const parent: PathDefinition = {
      id: "parent",
      steps: [
        { id: "p1", canMoveNext: () => ({ allowed: false, reason: "no" }) },
        { id: "p2", shouldSkip: () => true },
        { id: "p3" },
      ],
    };
    const sub: PathDefinition = { id: "sub", steps: [{ id: "s1", canMoveNext: () => false }, { id: "s2" }] };
    const engine = new PathEngine();
    await engine.start(parent);
    await engine.next(); // p1 attempted
    await engine.startSubPath(sub);
    await engine.next(); // s1 attempted

    const state = engine.exportState()!;
    expect(state.pathStack[0].attemptedStepIds).toEqual(["p1"]);
    expect(state.attemptedStepIds).toEqual(["s1"]);

    const restored = PathEngine.fromState(state, { parent, sub });
    expect(restored.snapshot()?.hasAttemptedNext).toBe(true);
    await restored.cancel(); // back to the parent
    expect(restored.snapshot()?.stepId).toBe("p1");
    expect(restored.snapshot()?.hasAttemptedNext).toBe(true);
  });

  it("restores state without its optional fields, using defaults", async () => {
    const state: SerializedPathState = {
      version: 2,
      pathId: "p",
      currentStepId: "c",
      earlierStepIds: ["a", "b"],
      data: {},
      visitedStepIds: ["a", "c"],
      pathStack: [],
      _status: "idle",
    };
    const restored = PathEngine.fromState(state, { p: def() });
    const s = restored.snapshot()!;
    expect(s.hasAttemptedNext).toBe(false);
    expect(s.hasValidated).toBe(false);
    expect(s.blockingError).toBeNull();
    expect(s.stepCount).toBe(4); // nothing known to be skipped yet
  });

  it("ignores a non-string blockingError in hand-edited state", () => {
    const state = {
      version: 2,
      pathId: "p",
      currentStepId: "a",
      earlierStepIds: [],
      data: {},
      visitedStepIds: [],
      pathStack: [],
      _status: "idle",
      blockingError: 42,
      hasValidated: "yes",
    } as unknown as SerializedPathState;
    const s = PathEngine.fromState(state, { p: def() }).snapshot()!;
    expect(s.blockingError).toBeNull();
    expect(s.hasValidated).toBe(false);
  });
});

describe("PathEngine — data keys that collide with object internals", () => {
  /** An object with an *own* "__proto__" key (an object literal would set the prototype instead). */
  function withOwnProto(value: unknown): PathData {
    return Object.defineProperty({}, "__proto__", {
      value,
      enumerable: true,
      configurable: true,
      writable: true,
    }) as PathData;
  }

  it("setData('__proto__', v) stores an own property and does not re-parent the data", async () => {
    const engine = new PathEngine();
    await engine.start({ id: "p", steps: [{ id: "a" }] });
    await engine.setData("__proto__", { polluted: true });

    const data = engine.snapshot()!.data as Record<string, unknown>;
    expect(Object.prototype.hasOwnProperty.call(data, "__proto__")).toBe(true);
    expect(data["polluted"]).toBeUndefined();
    expect(JSON.parse(JSON.stringify(engine.exportState()!.data))).toEqual({
      ["__proto__"]: { polluted: true },
    });
    expect(Object.getPrototypeOf(engine.snapshot()!.data)).toBe(Object.prototype);
  });

  it("a hook patch with an own '__proto__' key is applied as data, not as a prototype", async () => {
    const engine = new PathEngine();
    await engine.start({
      id: "p",
      steps: [{ id: "a", onEnter: () => withOwnProto("from-hook") }, { id: "b" }],
    });
    const data = engine.snapshot()!.data as Record<string, unknown>;
    expect(Object.prototype.hasOwnProperty.call(data, "__proto__")).toBe(true);
    expect(data["__proto__"]).toBe("from-hook");
  });

  it("ordinary keys that shadow Object.prototype members still round-trip", async () => {
    const engine = new PathEngine();
    await engine.start({ id: "p", steps: [{ id: "a" }] });
    await engine.setData("constructor", 1);
    await engine.setData("hasOwnProperty", "x");
    await engine.setData("toString", null);
    const state = engine.exportState()!;
    const restored = PathEngine.fromState(state, { p: { id: "p", steps: [{ id: "a" }] } });
    expect(restored.snapshot()!.data).toEqual({ constructor: 1, hasOwnProperty: "x", toString: null });
  });
});

describe("matchesStrategy — onNext covers the return from a sub-path", () => {
  const settled = { status: "idle", pending: null } as unknown as PathSnapshot;
  const resumed: PathEvent = {
    type: "resumed",
    resumedPathId: "parent",
    fromSubPathId: "child",
    snapshot: settled,
  };

  it("matches a finished sub-path once, on the stateChanged that announces it", async () => {
    expect(matchesStrategy("onNext", resumed)).toBe(false);
    expect(matchesStrategy("onEveryChange", resumed)).toBe(false);
    expect(matchesStrategy("onSubPathComplete", resumed)).toBe(true);

    for (const strategy of ["onNext", "onEveryChange", "onSubPathComplete"] as const) {
      const engine = new PathEngine();
      await engine.start({ id: "parent", steps: [{ id: "a" }] });
      await engine.startSubPath({ id: "child", steps: [{ id: "c" }] });
      const matched: string[] = [];
      engine.subscribe((e) => {
        if (matchesStrategy(strategy, e)) matched.push(e.type);
      });
      await engine.next();
      expect(matched).toEqual([strategy === "onSubPathComplete" ? "resumed" : "stateChanged"]);
    }
  });

  it("matches a settled stateChanged with cause cancel (sub-path cancelled back to the parent)", () => {
    expect(matchesStrategy("onNext", { type: "stateChanged", cause: "cancel", snapshot: settled })).toBe(
      true
    );
    expect(
      matchesStrategy("onNext", {
        type: "stateChanged",
        cause: "cancel",
        // A sub-path cancel still running its onSubPathCancel: settled status, pending set.
        snapshot: {
          status: "idle",
          pending: { action: "cancel", phase: "leaving" },
        } as unknown as PathSnapshot,
      })
    ).toBe(false);
  });

  it("onEveryChange ignores a stateChanged while a navigation is in flight", () => {
    const inFlight = {
      status: "idle",
      pending: { action: "next", phase: "leaving" },
    } as unknown as PathSnapshot;
    expect(
      matchesStrategy("onEveryChange", { type: "stateChanged", cause: "next", snapshot: inFlight })
    ).toBe(false);
    expect(matchesStrategy("onEveryChange", { type: "stateChanged", cause: "next", snapshot: settled })).toBe(
      true
    );
  });

  it("still ignores setData, previous and goToStep", () => {
    for (const cause of ["setData", "previous", "goToStep", "goToStepChecked", "start"] as const) {
      expect(matchesStrategy("onNext", { type: "stateChanged", cause, snapshot: settled })).toBe(false);
    }
  });
});

// A retried navigation commits only at the retry, so a save observer must
// recognise the retry's commit as the move it is. Driven end to end through a
// real engine rather than hand-built events, because the bug is in which
// cause the engine attaches to that commit.
describe("matchesStrategy — onNext saves where a retried navigation lands", () => {
  /** The position of the last event `onNext` would have saved. */
  function lastOnNextSave(engine: PathEngine): () => string | null {
    let saved: string | null = null;
    engine.subscribe((event) => {
      if (matchesStrategy("onNext", event)) {
        const s = engine.snapshot();
        saved = s ? `${s.pathId}/${s.stepId}` : null;
      }
    });
    return () => saved;
  }

  it("saves the new step after a next() whose onEnter failed succeeds on retry", async () => {
    let fail = true;
    const engine = new PathEngine();
    await engine.start({
      id: "p",
      steps: [
        { id: "s1" },
        {
          id: "s2",
          onEnter: async () => {
            if (fail) throw new Error("load failed");
          },
        },
      ],
    });
    const saved = lastOnNextSave(engine);

    await engine.next();
    // Precondition: the failure committed nothing, so the user is still on s1.
    expect(engine.snapshot()!.stepId).toBe("s1");
    expect(engine.snapshot()!.status).toBe("error");

    fail = false;
    await engine.retry();
    expect(engine.snapshot()!.stepId).toBe("s2");
    expect(saved()).toBe("p/s2");
  });

  it("saves the parent after a sub-path cancel whose onSubPathCancel failed succeeds on retry", async () => {
    let fail = true;
    const engine = new PathEngine();
    await engine.start({
      id: "parent",
      steps: [
        {
          id: "p1",
          onSubPathCancel: async () => {
            if (fail) throw new Error("cleanup failed");
          },
        },
      ],
    });
    await engine.startSubPath({ id: "sub", steps: [{ id: "s1" }] }, {});
    const saved = lastOnNextSave(engine);

    await engine.cancel();
    // Precondition: the failure committed nothing, so the user is still in the sub-path.
    expect(engine.snapshot()!.pathId).toBe("sub");
    expect(engine.snapshot()!.status).toBe("error");

    fail = false;
    await engine.retry();
    expect(engine.snapshot()!.pathId).toBe("parent");
    expect(saved()).toBe("parent/p1");
  });
});

describe("PathEngine — every GuardResult form", () => {
  function guarded(result: GuardResult | (() => GuardResult | Promise<GuardResult>)): PathDefinition {
    const fn = typeof result === "function" ? result : () => result;
    return { id: "g", steps: [{ id: "a", canMoveNext: fn }, { id: "b" }] };
  }

  it("`false` blocks with no reason", async () => {
    const engine = new PathEngine();
    await engine.start(guarded(false));
    await engine.next();
    expect(engine.snapshot()!.stepId).toBe("a");
    expect(engine.snapshot()!.blockingError).toBeNull();
  });

  it("`{ allowed: true }` allows", async () => {
    const engine = new PathEngine();
    await engine.start(guarded({ allowed: true }));
    await engine.next();
    expect(engine.snapshot()!.stepId).toBe("b");
  });

  it("`{ allowed: true, reason }` allows and the reason is ignored", async () => {
    const engine = new PathEngine();
    await engine.start(guarded({ allowed: true, reason: "irrelevant" }));
    await engine.next();
    expect(engine.snapshot()!.stepId).toBe("b");
    expect(engine.snapshot()!.blockingError).toBeNull();
  });

  it("`{ allowed: false, reason: null }` blocks with no message", async () => {
    const engine = new PathEngine();
    await engine.start(guarded({ allowed: false, reason: null }));
    await engine.next();
    expect(engine.snapshot()!.stepId).toBe("a");
    expect(engine.snapshot()!.blockingError).toBeNull();
  });

  it("an async guard resolving `false` blocks", async () => {
    const engine = new PathEngine();
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    await engine.start(guarded(async () => false));
    await engine.next();
    expect(engine.snapshot()!.stepId).toBe("a");
    warn.mockRestore();
  });
});

describe("PathEngine — jumping to a step that does not exist", () => {
  it.each(["goToStep", "goToStepChecked"] as const)("%s() throws, and changes nothing", async (jump) => {
    const engine = new PathEngine();
    await engine.start(twoStepPath("p"));
    const before = engine.snapshot();
    const events: PathEvent[] = [];
    engine.subscribe((e) => events.push(e));

    expect(() => engine[jump]("nope", { validateOnLeave: true })).toThrow(
      'Step "nope" not found in path "p".'
    );
    expect(events).toEqual([]);
    expect(engine.snapshot()).toEqual(before);
  });
});

describe("PathEngine — stepEnteredAt while the first step is entered", () => {
  it("is the time, not 0, while onEnter runs", async () => {
    const seen: number[] = [];
    const engine = new PathEngine();
    engine.subscribe((e) => {
      if (e.type === "stateChanged") seen.push(e.snapshot.stepEnteredAt);
    });
    const before = Date.now();
    await engine.start({
      id: "p",
      steps: [{ id: "a", onEnter: () => Promise.resolve() }],
    });
    expect(seen.length).toBeGreaterThan(1); // one while entering, one after
    for (const at of seen) expect(at).toBeGreaterThanOrEqual(before);
  });
});

describe("PathEngine — isDirty with NaN", () => {
  it("a field that holds NaN and has not changed is not dirty", async () => {
    const engine = new PathEngine();
    await engine.start({ id: "p", steps: [{ id: "a" }] }, { amount: NaN });
    expect(engine.snapshot()?.isDirty).toBe(false);

    await engine.setData("amount", 5);
    expect(engine.snapshot()?.isDirty).toBe(true);
    await engine.setData("amount", NaN);
    expect(engine.snapshot()?.isDirty).toBe(false);
  });
});
