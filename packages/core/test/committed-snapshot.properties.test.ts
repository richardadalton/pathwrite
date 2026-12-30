import { describe, it, expect, beforeEach } from "vitest";
import { captureExpectedConsole } from "#test-utils/console";
import fc from "fast-check";
import { isDeepStrictEqual } from "node:util";
import { PathEngine } from "@daltonr/pathwrite-core";
import type { PathSnapshot } from "@daltonr/pathwrite-core";
import { arbScenario, buildPaths, perform, position } from "#test-utils/scenarios";
import type { Action, Scenario } from "#test-utils/scenarios";

/**
 * Invariants for workstream 1 (docs/proposals/committed-snapshot.md).
 *
 * The engine must have one meaning of "current": the last committed state. A
 * navigation in flight may describe itself (snapshot.pending), but it must not
 * show a step, a position or data that has not been committed, and if it fails
 * it must leave committed state exactly as it found it.
 *
 * The generated paths put an observation point inside every guard, hook and
 * shouldSkip: those are the engine's await boundaries, so a pull taken there
 * sees whatever the engine has written to live state mid-navigation.
 *
 * These are written to fail against the engine as it was before workstream 1
 * (which advanced the live step index before onEnter, and left a failed
 * navigation on the new step), and to hold after it.
 *
 * The generator lives in test-utils/scenarios.ts, shared with the adapter
 * parity properties (workstream 2).
 */

/** Actions that run as a navigation: a draft that commits once, or fails and commits nothing. */
const NAVIGATIONS = new Set<Action["kind"]>([
  "next",
  "previous",
  "goToStep",
  "goToStepChecked",
  "startSubPath",
  "retry",
  "cancel",
]);

/** One observation of the engine: a snapshot it pushed, or one pulled from it. */
interface Observation {
  source: "push" | "pull";
  where: string;
  snapshot: PathSnapshot | null;
  /** A pull taken while the engine was already building a snapshot (see `building`). */
  nested?: boolean;
}

/**
 * Committed state, for comparing before and after a failed navigation.
 * Excludes what a failure is allowed to change (`error`, `status`, `pending`)
 * and what the *attempt* itself records, which is the user's action rather
 * than the navigation's result (`attemptedStepIds`, `hasAttemptedNext`).
 */
function committed(engine: PathEngine) {
  const exported = engine.exportState() as Record<string, unknown> | null;
  if (exported) {
    delete exported._status;
    delete exported.attemptedStepIds;
    for (const p of (exported.pathStack as Record<string, unknown>[]) ?? []) delete p.attemptedStepIds;
  }
  const snap = engine.snapshot() as Record<string, unknown> | null;
  if (snap) for (const k of ["error", "status", "pending", "hasAttemptedNext"]) delete snap[k];
  return { exported, snap };
}

/** Counters proving the generator reaches the states the invariants are about. */
const reached = { midFlightPulls: 0, subPaths: 0, failures: 0, choices: 0, suspends: 0, completions: 0 };

async function runScenario(s: Scenario) {
  const violations: string[] = [];
  let engine: PathEngine | null = null;
  let observations: Observation[] = [];
  let lastPushed: PathSnapshot | null | undefined;
  let inFlight = false;
  // How many snapshot() calls are on the stack. snapshot() evaluates the
  // current step's guards and fieldErrors, so a callback can run *inside* the
  // engine building a snapshot — including the one a commit announces. A look
  // taken there is part of that snapshot, not an outside observer watching a
  // navigation in flight, so the position checks below do not apply to it.
  let building = 0;

  const observe = (where: string) => {
    if (!engine) return;
    const nested = building > 0;
    const snapshot = engine.snapshot();
    observations.push({ source: "pull", where, snapshot, nested });
    if (nested) return;
    if (inFlight) reached.midFlightPulls++;
    // I1: a pulled snapshot equals the last pushed one.
    if (lastPushed !== undefined && !isDeepStrictEqual(snapshot, lastPushed)) {
      violations.push(
        `I1 at ${where}: pulled ${JSON.stringify(position(snapshot))} (${snapshot?.status}) ` +
          `but last pushed ${JSON.stringify(position(lastPushed))} (${lastPushed?.status})`
      );
    }
  };

  const { root, sub } = buildPaths(s, observe);
  engine = new PathEngine();
  const buildSnapshot = engine.snapshot.bind(engine);
  // An own property shadows the prototype method, so the engine's internal
  // this.snapshot() calls are counted too.
  engine.snapshot = () => {
    building++;
    try {
      return buildSnapshot();
    } finally {
      building--;
    }
  };
  // Set by the subscriber below, and reset at the start of every action.
  let completedDuringAction: boolean;
  engine.subscribe((event) => {
    if (event.type === "completed") completedDuringAction = true;
    // Two events announce that there is no longer a path, without carrying a
    // snapshot: a top-level cancel, and a completion that dismisses the path.
    if (event.type === "cancelled" || (event.type === "completed" && s.completionBehaviour === "dismiss")) {
      lastPushed = null;
      return;
    }
    // `resumed` adds what finished, and must change nothing: a subscriber that
    // listens for stateChanged alone is up to date while there is a path.
    if (event.type === "resumed" && !isDeepStrictEqual(event.snapshot, lastPushed)) {
      violations.push("I1 resumed carries a snapshot that no stateChanged announced");
    }
    if (event.type !== "stateChanged") return;
    lastPushed = event.snapshot;
    observations.push({ source: "push", where: event.type, snapshot: event.snapshot });
  });

  const checkStatus = (o: Observation) => {
    // I3: only settled statuses are ever observable.
    const st = o.snapshot?.status;
    if (st !== undefined && st !== "idle" && st !== "completed" && st !== "error") {
      violations.push(`I3 at ${o.source} ${o.where}: status "${st}"`);
    }
  };

  try {
    await engine.start(root, { n: 0 });
  } catch {
    /* a failed start leaves an engine the actions can still drive */
  }
  observations.forEach(checkStatus);

  for (const action of s.actions) {
    const before = engine.snapshot();
    const committedBefore = committed(engine);
    if (action.kind === "startSubPath") reached.subPaths++;
    if (before?.formId) reached.choices++;
    if (action.kind === "suspend" && before?.status === "error") reached.suspends++;
    observations = [];
    completedDuringAction = false;
    inFlight = true;
    await perform(engine, sub, action);
    inFlight = false;
    // I1 at rest: once the action has finished, a pull equals what the engine
    // last announced. Hooks are the only other observation points, and the
    // next action pushes before its hooks run, so without this a change made
    // with no event at all (one that ends an action) would never be compared.
    observe(`after ${action.kind}`);
    const after = engine.snapshot();
    observations.forEach(checkStatus);
    if (completedDuringAction) reached.completions++;

    // The single-commit rule below is about one navigation. restart() commits
    // its first step at once and then again when onEnter finishes (D2 of
    // workstream 1), and a completion with completionBehaviour "reset" or
    // "dismiss" commits the completion and then restarts or removes the path.
    // Those land in more than one place by design; I1's first half (pulled
    // equals last pushed) still covers them.
    const singleCommit =
      action.kind !== "restart" && !(completedDuringAction && s.completionBehaviour !== "stayOnFinal");

    // I1, second half: the position changes once, at the commit, and nothing
    // observed shows any other. The commit is the action's last push. Before
    // it, every observation shows where the navigation started; from it on,
    // every one shows where it landed. (A guard started by snapshot() can
    // resume after its first await, once the commit has gone out, so pulls do
    // come after the last push.) Pulls nested inside a snapshot() being built
    // belong to that snapshot, which is checked as the push it becomes.
    const lastPush = observations.map((o) => o.source).lastIndexOf("push");
    observations.forEach((o, i) => {
      if (o.nested || !singleCommit) return;
      const expected = i < lastPush ? before : after;
      if (!isDeepStrictEqual(position(o.snapshot), position(expected))) {
        violations.push(
          `I1 during ${action.kind} at ${o.source} ${o.where} ` +
            `(${i < lastPush ? "before" : "at or after"} the commit): ` +
            `shows ${JSON.stringify(position(o.snapshot))}, expected ${JSON.stringify(position(expected))}`
        );
      }
    });

    // I2: a navigation that ends in error commits nothing.
    // A completion with completionBehaviour "reset" restarts the path, and a
    // restart's first onEnter failing leaves that first step committed with
    // the error (D2 of workstream 1), so it is not a navigation that failed.
    const failed = after?.error != null && NAVIGATIONS.has(action.kind) && singleCommit;
    if (failed) {
      reached.failures++;
      const committedAfter = committed(engine);
      if (!isDeepStrictEqual(committedAfter, committedBefore)) {
        violations.push(
          `I2 after failed ${action.kind} (${after?.error?.phase}): ` +
            `position ${JSON.stringify(position(before))} -> ${JSON.stringify(position(after))}, ` +
            `data ${JSON.stringify(committedBefore.exported?.data)} -> ${JSON.stringify(committedAfter.exported?.data)}`
        );
      }
    }
  }
  return violations;
}

describe("committed snapshot invariants (workstream 1)", () => {
  beforeEach(() => {
    // Generated steps include async shouldSkip and async guards, which the
    // engine warns about when a snapshot cannot evaluate them synchronously.
    // Those warnings are expected; anything else is not.
    captureExpectedConsole(["has an async shouldSkip", "Async guard detected on step"]);
  });

  // One property per invariant, so each is shown to fail on its own rather
  // than the first to shrink hiding the others.
  const holds = (invariant: "I1" | "I2" | "I3") => async () => {
    await fc.assert(
      fc.asyncProperty(arbScenario(), async (s) => {
        const violations = (await runScenario(s)).filter((v) => v.startsWith(invariant));
        expect(violations, violations.slice(0, 5).join("\n")).toEqual([]);
      }),
      { numRuns: 300 }
    );
  };

  it("I1: a pulled snapshot equals the last pushed one, and shows only committed positions", holds("I1"));
  it("I2: a navigation that fails commits nothing", holds("I2"));
  it("I3: only settled statuses are ever observable", holds("I3"));

  it("the generator reaches the states the invariants are about", () => {
    // Precondition, asserted rather than assumed: a property that never
    // observes mid-flight, never fails and never nests proves nothing.
    expect(reached.midFlightPulls).toBeGreaterThan(0);
    expect(reached.failures).toBeGreaterThan(0);
    expect(reached.subPaths).toBeGreaterThan(0);
    expect(reached.choices).toBeGreaterThan(0);
    expect(reached.suspends).toBeGreaterThan(0);
    expect(reached.completions).toBeGreaterThan(0);
  });
});
