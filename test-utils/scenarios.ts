import fc from "fast-check";
import type { PathDefinition, PathEngine, PathStep, PathSnapshot, StepChoice } from "@daltonr/pathwrite-core";

/**
 * Generated paths and action sequences, shared by the engine's committed-snapshot
 * invariants (workstream 1) and the adapter parity properties (workstream 2,
 * docs/proposals/adapter-parity.md).
 *
 * A scenario is a root path and a sub-path whose steps have generated guards,
 * hooks and shouldSkip, optionally a StepChoice, and a list of actions to drive
 * the engine with. Every guard, hook and shouldSkip calls `observe` at its await
 * boundaries, which is where a pull taken mid-navigation sees whatever the
 * engine has written to live state.
 */

export type Behaviour = "ok" | "failOnce" | "failAlways";
export type GuardBehaviour = "allow" | "block" | "asyncAllow" | "throwOnce";

export interface StepSpec {
  guard: GuardBehaviour;
  onLeave: Behaviour | "none";
  onEnter: Behaviour | "none";
  skip: "none" | "syncNo" | "asyncNo";
}

export interface Scenario {
  root: StepSpec[];
  sub: StepSpec[];
  choiceAt: number | null;
  subComplete: Behaviour | "none";
  subCancel: Behaviour | "none";
  completionBehaviour: NonNullable<PathDefinition["completionBehaviour"]>;
  actions: Action[];
}

export type Action =
  | { kind: "next" }
  | { kind: "previous" }
  | { kind: "goToStep"; pick: number }
  | { kind: "goToStepChecked"; pick: number }
  | { kind: "startSubPath" }
  | { kind: "retry" }
  | { kind: "setData"; value: number }
  | { kind: "suspend" }
  | { kind: "cancel" }
  | { kind: "restart" }
  | { kind: "validate" }
  | { kind: "resetStep" }
  /** Replace the engine with a fresh one on the same path. Only an adapter driver can act on it. */
  | { kind: "swapEngine" };

const arbBehaviour = fc.constantFrom<Behaviour | "none">("none", "none", "ok", "failOnce", "failAlways");
const arbStep: fc.Arbitrary<StepSpec> = fc.record({
  guard: fc.constantFrom<GuardBehaviour>("allow", "allow", "block", "asyncAllow", "throwOnce"),
  onLeave: arbBehaviour,
  onEnter: arbBehaviour,
  skip: fc.constantFrom<StepSpec["skip"]>("none", "none", "syncNo", "asyncNo"),
});

/** Every action an engine can take. `swapEngine` is left out unless asked for. */
export function arbAction(options: { swapEngine?: boolean } = {}): fc.Arbitrary<Action> {
  const actions: { weight: number; arbitrary: fc.Arbitrary<Action> }[] = [
    { weight: 5, arbitrary: fc.constant({ kind: "next" as const }) },
    { weight: 2, arbitrary: fc.constant({ kind: "previous" as const }) },
    { weight: 1, arbitrary: fc.nat(9).map((pick) => ({ kind: "goToStep" as const, pick })) },
    { weight: 1, arbitrary: fc.nat(9).map((pick) => ({ kind: "goToStepChecked" as const, pick })) },
    { weight: 2, arbitrary: fc.constant({ kind: "startSubPath" as const }) },
    { weight: 3, arbitrary: fc.constant({ kind: "retry" as const }) },
    { weight: 1, arbitrary: fc.nat(99).map((value) => ({ kind: "setData" as const, value })) },
    { weight: 1, arbitrary: fc.constant({ kind: "suspend" as const }) },
    { weight: 1, arbitrary: fc.constant({ kind: "cancel" as const }) },
    { weight: 1, arbitrary: fc.constant({ kind: "restart" as const }) },
    { weight: 1, arbitrary: fc.constant({ kind: "validate" as const }) },
    { weight: 1, arbitrary: fc.constant({ kind: "resetStep" as const }) },
  ];
  if (options.swapEngine)
    actions.push({ weight: 1, arbitrary: fc.constant({ kind: "swapEngine" as const }) });
  return fc.oneof(...actions);
}

export function arbScenario(options: { swapEngine?: boolean } = {}): fc.Arbitrary<Scenario> {
  return fc
    .record({
      root: fc.array(arbStep, { minLength: 2, maxLength: 5 }),
      sub: fc.array(arbStep, { minLength: 1, maxLength: 3 }),
      choice: fc.option(fc.nat(4), { nil: null }),
      subComplete: arbBehaviour,
      subCancel: arbBehaviour,
      completionBehaviour: fc.constantFrom<Scenario["completionBehaviour"]>(
        "stayOnFinal",
        "stayOnFinal",
        "reset",
        "dismiss"
      ),
      actions: fc.array(arbAction(options), { minLength: 1, maxLength: 12 }),
    })
    .map(({ choice, root, ...rest }) => ({
      ...rest,
      root,
      choiceAt: choice === null ? null : choice % root.length,
    }));
}

export const tick = () => Promise.resolve();

/**
 * Builds the scenario's paths. Every callback records a pull before returning.
 *
 * `pause`, if given, is awaited in every async callback after its first await,
 * while the navigation that called it is still in flight. A shell property
 * uses it to let the framework render and inspect the DOM mid-navigation.
 * Without it the callbacks' timing is exactly as before.
 */
export function buildPaths(
  s: Scenario,
  observe: (where: string) => void,
  pause?: (where: string) => Promise<void>
) {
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
          if (pause) await pause(key);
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
        if (pause) await pause(`${key}.canMoveNext`);
        return true;
      };
    if (spec.guard === "throwOnce")
      s.canMoveNext = async () => {
        await tick();
        observe(`${key}.canMoveNext`);
        if (pause) await pause(`${key}.canMoveNext`);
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
        if (pause) await pause(`${key}.shouldSkip`);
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
  const root: PathDefinition = { id: "root", steps: rootSteps, completionBehaviour: s.completionBehaviour };
  return { root, sub };
}

/** Where the user is: what a shell renders from. */
export const position = (s: PathSnapshot | null) =>
  s && {
    pathId: s.pathId,
    stepId: s.stepId,
    formId: s.formId,
    stepIndex: s.stepIndex,
    nestingLevel: s.nestingLevel,
  };

/**
 * Runs one action on the engine, mapping a generated pick onto a real step id.
 * `swapEngine` does nothing here: replacing the engine is the caller's job.
 * A rejected call is a legitimate outcome; properties are about state, so it
 * is swallowed.
 */
export async function perform(engine: PathEngine, sub: PathDefinition, a: Action): Promise<void> {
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
        if (!snap) return;
        return await engine.setData("n", a.value);
      case "suspend":
        return await engine.suspend();
      case "cancel":
        if (!snap) return;
        return await engine.cancel();
      case "restart":
        return await engine.restart();
      case "validate":
        return engine.validate();
      case "resetStep":
        if (!snap) return;
        return await engine.resetStep();
      case "swapEngine":
        return;
    }
  } catch {
    /* a rejected call is a legitimate outcome */
  }
}
