import { describe, it, expect, beforeEach } from "vitest";
import { captureExpectedConsole } from "#test-utils/console";
import fc from "fast-check";
import { isDeepStrictEqual } from "node:util";
import { PathEngine } from "@daltonr/pathwrite-core";
import type { PathDefinition, PathStep, PathSnapshot, StepChoice } from "@daltonr/pathwrite-core";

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
 */

type Behaviour = "ok" | "failOnce" | "failAlways";
type GuardBehaviour = "allow" | "block" | "asyncAllow" | "throwOnce";

interface StepSpec {
  guard: GuardBehaviour;
  onLeave: Behaviour | "none";
  onEnter: Behaviour | "none";
  skip: "none" | "syncNo" | "asyncNo";
}

interface Scenario {
  root: StepSpec[];
  sub: StepSpec[];
  choiceAt: number | null;
  subComplete: Behaviour | "none";
  subCancel: Behaviour | "none";
  actions: Action[];
}

type Action =
  | { kind: "next" }
  | { kind: "previous" }
  | { kind: "goToStep"; pick: number }
  | { kind: "goToStepChecked"; pick: number }
  | { kind: "startSubPath" }
  | { kind: "retry" }
  | { kind: "setData"; value: number };

const arbBehaviour = fc.constantFrom<Behaviour | "none">("none", "none", "ok", "failOnce", "failAlways");
const arbStep: fc.Arbitrary<StepSpec> = fc.record({
  guard: fc.constantFrom<GuardBehaviour>("allow", "allow", "block", "asyncAllow", "throwOnce"),
  onLeave: arbBehaviour,
  onEnter: arbBehaviour,
  skip: fc.constantFrom<StepSpec["skip"]>("none", "none", "syncNo", "asyncNo"),
});
const arbAction: fc.Arbitrary<Action> = fc.oneof(
  { weight: 5, arbitrary: fc.constant({ kind: "next" as const }) },
  { weight: 2, arbitrary: fc.constant({ kind: "previous" as const }) },
  { weight: 1, arbitrary: fc.nat(9).map((pick) => ({ kind: "goToStep" as const, pick })) },
  { weight: 1, arbitrary: fc.nat(9).map((pick) => ({ kind: "goToStepChecked" as const, pick })) },
  { weight: 2, arbitrary: fc.constant({ kind: "startSubPath" as const }) },
  { weight: 3, arbitrary: fc.constant({ kind: "retry" as const }) },
  { weight: 1, arbitrary: fc.nat(99).map((value) => ({ kind: "setData" as const, value })) }
);
const arbScenario: fc.Arbitrary<Scenario> = fc
  .record({
    root: fc.array(arbStep, { minLength: 2, maxLength: 5 }),
    sub: fc.array(arbStep, { minLength: 1, maxLength: 3 }),
    choice: fc.option(fc.nat(4), { nil: null }),
    subComplete: arbBehaviour,
    subCancel: arbBehaviour,
    actions: fc.array(arbAction, { minLength: 1, maxLength: 12 }),
  })
  .map(({ choice, root, ...rest }) => ({
    ...rest,
    root,
    choiceAt: choice === null ? null : choice % root.length,
  }));

/** One observation of the engine: a snapshot it pushed, or one pulled from it. */
interface Observation {
  source: "push" | "pull";
  where: string;
  snapshot: PathSnapshot | null;
  /** A pull taken while the engine was already building a snapshot (see `building`). */
  nested?: boolean;
}

const tick = () => Promise.resolve();

/** Builds the scenario's paths. Every callback records a pull before returning. */
function buildPaths(s: Scenario, observe: (where: string) => void) {
  const counts = new Map<string, number>();
  const fails = (key: string, b: Behaviour) => {
    const n = (counts.get(key) ?? 0) + 1;
    counts.set(key, n);
    return b === "failAlways" || (b === "failOnce" && n === 1);
  };
  const hook = (key: string, b: Behaviour | "none") =>
    b === "none"
      ? undefined
      : async () => {
          observe(key);
          await tick();
          observe(key);
          if (fails(key, b)) throw new Error(`${key} failed`);
          return { [key]: (counts.get(key) ?? 0) as number };
        };

  const step = (pathId: string, id: string, spec: StepSpec): PathStep => {
    const key = `${pathId}:${id}`;
    const s: PathStep = { id };
    // Guards are also called by snapshot() to compute canMoveNext. A guard
    // that pulled synchronously would re-enter snapshot(), so pulls in guards
    // happen only after an await.
    if (spec.guard === "block") s.canMoveNext = () => ({ allowed: false, reason: "blocked" });
    if (spec.guard === "asyncAllow")
      s.canMoveNext = async () => {
        await tick();
        observe(`${key}.canMoveNext`);
        return true;
      };
    if (spec.guard === "throwOnce")
      s.canMoveNext = async () => {
        await tick();
        observe(`${key}.canMoveNext`);
        if (fails(`${key}.canMoveNext`, "failOnce")) throw new Error("guard failed");
        return true;
      };
    s.onLeave = hook(`${key}.onLeave`, spec.onLeave);
    s.onEnter = hook(`${key}.onEnter`, spec.onEnter);
    if (spec.skip === "syncNo")
      s.shouldSkip = () => {
        observe(`${key}.shouldSkip`);
        return false;
      };
    if (spec.skip === "asyncNo")
      s.shouldSkip = async () => {
        observe(`${key}.shouldSkip`);
        await tick();
        observe(`${key}.shouldSkip`);
        return false;
      };
    return s;
  };

  const sub: PathDefinition = { id: "sub", steps: s.sub.map((spec, i) => step("sub", `s${i}`, spec)) };
  const rootSteps: (PathStep | StepChoice)[] = s.root.map((spec, i) => {
    const plain = step("root", `r${i}`, spec);
    plain.onSubPathComplete = hook(`root:r${i}.onSubPathComplete`, s.subComplete);
    plain.onSubPathCancel = hook(`root:r${i}.onSubPathCancel`, s.subCancel);
    if (i !== s.choiceAt) return plain;
    const choice: StepChoice = {
      id: `r${i}`,
      select: ({ data }) => ((data.n as number) % 2 === 0 ? `r${i}-even` : `r${i}-odd`),
      steps: [
        { ...plain, id: `r${i}-even` },
        { ...plain, id: `r${i}-odd` },
      ],
    };
    return choice;
  });
  return { root: { id: "root", steps: rootSteps } as PathDefinition, sub };
}

/** Where the user is: what a shell renders from. */
const position = (s: PathSnapshot | null) =>
  s && {
    pathId: s.pathId,
    stepId: s.stepId,
    formId: s.formId,
    stepIndex: s.stepIndex,
    nestingLevel: s.nestingLevel,
  };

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

/** Runs one action, mapping a generated pick onto a real step id. */
async function perform(engine: PathEngine, sub: PathDefinition, a: Action): Promise<void> {
  const snap = engine.snapshot();
  try {
    switch (a.kind) {
      case "next":
        return await engine.next();
      case "previous":
        return await engine.previous();
      case "goToStep":
      case "goToStepChecked": {
        if (!snap) return;
        const ids = snap.steps.map((st) => st.id);
        const target = ids[a.pick % ids.length];
        return await (a.kind === "goToStep" ? engine.goToStep(target) : engine.goToStepChecked(target));
      }
      case "startSubPath":
        if (!snap || snap.nestingLevel > 0) return;
        return await engine.startSubPath(sub, {});
      case "retry":
        return await engine.retry();
      case "setData":
        return await engine.setData("n", a.value);
    }
  } catch {
    /* a rejected navigation is a legitimate outcome; the invariants are about state */
  }
}

/** Counters proving the generator reaches the states the invariants are about. */
const reached = { midFlightPulls: 0, subPaths: 0, failures: 0, choices: 0 };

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
  engine.subscribe((event) => {
    if (event.type !== "stateChanged" && event.type !== "resumed") return;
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
    observations = [];
    inFlight = true;
    await perform(engine, sub, action);
    inFlight = false;
    const after = engine.snapshot();
    observations.forEach(checkStatus);

    // I1, second half: the position changes once, at the commit, and nothing
    // observed shows any other. The commit is the action's last push. Before
    // it, every observation shows where the navigation started; from it on,
    // every one shows where it landed. (A guard started by snapshot() can
    // resume after its first await, once the commit has gone out, so pulls do
    // come after the last push.) Pulls nested inside a snapshot() being built
    // belong to that snapshot, which is checked as the push it becomes.
    const lastPush = observations.map((o) => o.source).lastIndexOf("push");
    observations.forEach((o, i) => {
      if (o.nested) return;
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
    const failed = after?.error != null && action.kind !== "setData";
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
      fc.asyncProperty(arbScenario, async (s) => {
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
  });
});
