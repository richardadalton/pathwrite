import fc from "fast-check";
import { PathEngine } from "@daltonr/pathwrite-core";
import type { PathDefinition, PathSnapshot } from "@daltonr/pathwrite-core";
import { arbScenario, buildPaths, perform } from "./scenarios";
import type { Scenario } from "./scenarios";
import { propertyRuns } from "./parity";

/**
 * P2 of the adapter parity properties (docs/proposals/adapter-parity.md):
 * a mounted PathShell, driven through any generated path and action
 * sequence,
 *
 * - never throws, and logs nothing unexpected (each file's captureExpectedConsole);
 * - renders the step content keyed `pathId:(formId ?? stepId)`, or the
 *   completion panel, or the empty state, for the engine's current snapshot,
 *   with the error panel in place of the footer when `status` is "error";
 * - has Next disabled exactly when `pending !== null`;
 * - keeps the same step DOM node while the step does not change.
 *
 * After the generated actions, the harness tries to finish the path (up to
 * FINISH_ATTEMPTS calls to `next`, or `retry` from an error), so the
 * completion panel is reached often enough to be checked.
 *
 * The shell is inspected after every action, and also mid-navigation: the
 * generated hooks await a pause in which the framework renders and the DOM is
 * checked while the navigation is still pending.
 *
 * Written once here; each adapter supplies a driver for its own shell.
 */

/** Labels every driver passes to its shell, so Next can be found by its text in all six. */
export const SHELL_LABELS = {
  nextLabel: "NEXT",
  completeLabel: "COMPLETE",
  loadingLabel: "LOADING",
} as const;

/** The attribute each step's content element carries, holding its key. */
export const STEP_ATTR = "data-pw-step";

export interface ShellDriver {
  /**
   * Mount the adapter's PathShell on `engine` with `path`, the
   * SHELL_LABELS, no auto start, and one content element per key in `keys`,
   * each carrying `data-pw-step="<key>"`.
   */
  mount(engine: PathEngine, path: PathDefinition, keys: string[]): Promise<void>;
  /** The element the shell is rendered into. */
  root(): HTMLElement;
  /** Let the framework render pending updates. Safe to call mid-navigation. */
  flush(): Promise<void>;
  /** Point the shell at a different engine, in its own idiom. */
  swapEngine(engine: PathEngine): Promise<void>;
  /** Run an action the way the framework needs it run. */
  run(action: () => Promise<void>): Promise<void>;
  unmount(): void;
}

export interface ShellReached {
  checks: number;
  midFlightChecks: number;
  pendingChecks: number;
  errorPanels: number;
  completions: number;
  empties: number;
  choices: number;
  subPaths: number;
  identityChecks: number;
  swaps: number;
}

export function newShellReached(): ShellReached {
  return {
    checks: 0,
    midFlightChecks: 0,
    pendingChecks: 0,
    errorPanels: 0,
    completions: 0,
    empties: 0,
    choices: 0,
    subPaths: 0,
    identityChecks: 0,
    swaps: 0,
  };
}

/**
 * Every content key any generated scenario can need (arbScenario makes at most
 * 5 root steps and 3 sub-path steps), for shells whose step templates are
 * written statically, such as Angular's.
 */
export const ALL_STEP_KEYS: string[] = [
  ...[0, 1, 2, 3, 4].flatMap((i) => [`root:r${i}`, `root:r${i}-even`, `root:r${i}-odd`]),
  ...[0, 1, 2].map((i) => `sub:s${i}`),
];

/** Every content key the scenario's paths can need. */
export function stepKeys(s: Scenario): string[] {
  const root = s.root.flatMap((_, i) =>
    i === s.choiceAt ? [`root:r${i}-even`, `root:r${i}-odd`] : [`root:r${i}`]
  );
  return [...root, ...s.sub.map((_, i) => `sub:s${i}`)];
}

/** How many `next` (or `retry`, from an error) calls the finishing phase makes at most. */
const FINISH_ATTEMPTS = 12;

const keyOf = (s: PathSnapshot) => `${s.pathId}:${s.formId ?? s.stepId}`;
const LABELS: string[] = Object.values(SHELL_LABELS);

function nextButtons(root: HTMLElement): HTMLButtonElement[] {
  return Array.from(root.querySelectorAll<HTMLButtonElement>("button")).filter(
    (b) =>
      LABELS.includes((b.textContent ?? "").trim()) || LABELS.includes(b.getAttribute("aria-label") ?? "")
  );
}

/**
 * Every way the button states whether it is disabled: the `disabled`
 * property, and `aria-disabled` where the shell sets it (React Native's
 * accessibilityState). Each must agree with `pending`: a button announced as
 * disabled that still takes presses is as wrong as the reverse.
 */
const disabledStates = (b: HTMLButtonElement): Record<string, boolean> => {
  const aria = b.getAttribute("aria-disabled");
  return { disabled: b.disabled, ...(aria === null ? {} : { "aria-disabled": aria === "true" }) };
};

export async function runShellScenario(
  s: Scenario,
  makeDriver: () => ShellDriver,
  reached: ShellReached
): Promise<string[]> {
  const violations: string[] = [];
  const driver = makeDriver();
  let engine: PathEngine | null = null;
  let inFlight = false;
  // Step node identity: the content element last seen, and its key.
  let lastKey: string | null = null;
  let lastNode: Element | null = null;
  const forgetNode = () => {
    lastKey = null;
    lastNode = null;
  };

  const check = (where: string) => {
    if (!engine) return;
    const snap = engine.snapshot();
    const root = driver.root();
    const text = root.textContent ?? "";
    const markers = Array.from(root.querySelectorAll(`[${STEP_ATTR}]`));
    const shown = markers.map((m) => m.getAttribute(STEP_ATTR));
    const fail = (msg: string) => violations.push(`P2 at ${where}: ${msg}`);
    reached.checks++;
    if (inFlight) reached.midFlightChecks++;

    if (snap === null) {
      reached.empties++;
      forgetNode();
      if (!text.includes("No active path.")) fail("no active path, but the empty state is not shown");
      if (markers.length) fail(`no active path, but step content ${shown.join(", ")} is shown`);
      return;
    }
    if (snap.status === "completed") {
      reached.completions++;
      forgetNode();
      if (!text.includes("All done.")) fail("completed, but the completion panel is not shown");
      if (markers.length) fail(`completed, but step content ${shown.join(", ")} is shown`);
      return;
    }

    const key = keyOf(snap);
    if (snap.formId) reached.choices++;
    if (snap.nestingLevel > 0) reached.subPaths++;
    if (shown.length !== 1 || shown[0] !== key) {
      fail(
        `on ${key} (${snap.status}${snap.pending ? `, pending ${snap.pending.action}` : ""}), but step content shown is [${shown.join(", ")}]`
      );
    }

    const buttons = nextButtons(root);
    if (snap.status === "error") {
      reached.errorPanels++;
      if (!text.includes("Something went wrong.") && !text.includes("Still having trouble."))
        fail(`status is error on ${key}, but the error panel is not shown`);
      if (buttons.length) fail(`status is error on ${key}, but Next is shown beside the error panel`);
    } else if (buttons.length !== 1) {
      fail(`on ${key}, expected one Next button, found ${buttons.length}`);
    } else {
      const pending = snap.pending !== null;
      if (pending) reached.pendingChecks++;
      for (const [how, disabled] of Object.entries(disabledStates(buttons[0]))) {
        if (disabled !== pending)
          fail(
            `on ${key}, Next is ${disabled ? "disabled" : "enabled"} (${how}) while pending is ${JSON.stringify(snap.pending)}`
          );
      }
    }

    if (markers.length === 1) {
      if (lastKey === key && lastNode) {
        reached.identityChecks++;
        if (markers[0] !== lastNode)
          fail(`the content node for ${key} was replaced while the step did not change`);
      }
      lastKey = key;
      lastNode = markers[0];
    }
  };

  const { root, sub } = buildPaths(
    s,
    () => {},
    async (where) => {
      // Only inside an action the harness is running. snapshot() also starts
      // async guards it never awaits, whose pauses can land at any moment, such
      // as halfway through an engine swap.
      if (!inFlight) return;
      await driver.flush();
      if (inFlight) check(`mid-flight ${where}`);
    }
  );

  let unsubscribe = () => {};
  const watch = (e: PathEngine) => {
    unsubscribe();
    // A completed or cancelled path is gone: the next step shown is new
    // content, even if its key matches.
    unsubscribe = e.subscribe((event) => {
      if (event.type === "completed" || event.type === "cancelled") forgetNode();
    });
  };

  try {
    engine = new PathEngine();
    watch(engine);
    await driver.mount(engine, root, stepKeys(s));
    check("after mount");

    inFlight = true;
    await driver.run(async () => {
      try {
        await engine!.start(root, { n: 0 });
      } catch {
        /* a failed start leaves an engine the actions can still drive */
      }
    });
    inFlight = false;
    await driver.flush();
    check("after start");

    for (const action of s.actions) {
      if (action.kind === "swapEngine") {
        const next = new PathEngine();
        try {
          await next.start(root, { n: 0 });
        } catch {
          /* as above */
        }
        watch(next);
        await driver.swapEngine(next);
        engine = next;
        forgetNode();
        await driver.flush();
        reached.swaps++;
        check("after swapEngine");
        continue;
      }
      // A restart enters the first step afresh, even if it is the one shown.
      if (action.kind === "restart") forgetNode();
      inFlight = true;
      const current = engine;
      await driver.run(() => perform(current, sub, action));
      inFlight = false;
      await driver.flush();
      check(`after ${action.kind}`);
    }

    // Then try to finish the path. Random sequences rarely reach the end, so
    // without this the completion panel would hardly ever be checked. Guards
    // that block or hooks that keep failing can stop it, which is fine.
    for (let i = 0; i < FINISH_ATTEMPTS; i++) {
      const snap = engine.snapshot();
      if (snap === null || snap.status === "completed") break;
      const current = engine;
      inFlight = true;
      await driver.run(() =>
        perform(current, sub, snap.status === "error" ? { kind: "retry" } : { kind: "next" })
      );
      inFlight = false;
      await driver.flush();
      check("finishing the path");
    }
  } finally {
    unsubscribe();
    driver.unmount();
  }
  return violations;
}

const plainStep = { guard: "allow", onLeave: "none", onEnter: "none", skip: "none" } as const;

/**
 * Run on every property run besides the generated scenarios: a path that keeps
 * its completed state (`stayOnFinal`) and finishes, through a sub-path and a
 * StepChoice, so the completion panel is always checked. Generated scenarios
 * reach it only a few times in 30 runs.
 */
export const COMPLETING_SCENARIO: Scenario = {
  root: [plainStep, { ...plainStep, guard: "asyncAllow", onEnter: "ok" }],
  sub: [plainStep],
  choiceAt: 1,
  subComplete: "ok",
  subCancel: "none",
  completionBehaviour: "stayOnFinal",
  actions: [{ kind: "startSubPath" }, { kind: "next" }],
};

/** Default runs for P2 (D5): each run mounts a shell, so it is far costlier than P1. */
export const SHELL_RUNS = 30;

/**
 * Test timeout for a P2 property, scaled to its run count: about 50ms a run
 * alone, several times that when the whole suite runs in parallel.
 */
export const shellTimeout = () => 20_000 + propertyRuns(SHELL_RUNS) * 500;

/** The P2 property for one shell. */
export async function assertShellSafety(
  makeDriver: () => ShellDriver,
  reached: ShellReached,
  runs = propertyRuns(SHELL_RUNS)
): Promise<void> {
  await fc.assert(
    fc.asyncProperty(arbScenario({ swapEngine: true }), async (s) => {
      const violations = await runShellScenario(s, makeDriver, reached);
      if (violations.length) throw new Error(violations.slice(0, 5).join("\n"));
    }),
    { numRuns: runs, examples: [[COMPLETING_SCENARIO]] }
  );
}
