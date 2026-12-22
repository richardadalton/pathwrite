import fc from "fast-check";
import { isDeepStrictEqual } from "node:util";
import { PathEngine } from "@daltonr/pathwrite-core";
import type { PathSnapshot } from "@daltonr/pathwrite-core";
import { arbScenario, buildPaths, COMPLETING_SCENARIO, perform, position } from "./scenarios";
import type { Scenario } from "./scenarios";

/**
 * P1 of the adapter parity properties (docs/proposals/adapter-parity.md):
 * for any generated path and action sequence, at every observation point, the
 * snapshot an adapter exposes deep-equals `engine.snapshot()`.
 *
 * Written once here; each adapter supplies a driver for its own framework.
 */

/** How an adapter is mounted, read and re-pointed at an engine. */
export interface ParityDriver {
  /** Mount the adapter's hook (or facade) on `engine`. */
  mount(engine: PathEngine): Promise<void>;
  /** The snapshot the adapter exposes right now, without flushing. */
  read(): PathSnapshot | null;
  /**
   * Other places the adapter exposes the same snapshot, which must agree too
   * (Angular's `state$` beside its signal). Keyed by a name for messages.
   */
  alsoExposed?(): Record<string, PathSnapshot | null>;
  /** Let the framework apply pending updates. */
  flush(): Promise<void>;
  /** Point the adapter at a different engine, in its own idiom. */
  swapEngine(engine: PathEngine): Promise<void>;
  /** Run an action the way the framework needs it run (React wraps it in act()). */
  run(action: () => Promise<void>): Promise<void>;
  unmount(): void;
}

/**
 * When the comparison is made (D1).
 * - "sync": after every engine event, from a subscriber registered after the
 *   adapter's, and at every await boundary inside hooks, with no flush. For
 *   adapters whose store can be read synchronously after a write: Vue, Solid,
 *   Svelte, Angular.
 * - "afterAction": after each action, once the framework has flushed. For
 *   React and React Native, which apply an update only when they re-render.
 */
export type ParityMode = "sync" | "afterAction";

/** Counters proving the generator reaches the states the property is about. */
export interface ParityReached {
  comparisons: number;
  midFlightComparisons: number;
  swaps: number;
  oldEngineEvents: number;
  suspendsFromError: number;
  subPaths: number;
  /** Sub-paths that completed back into their parent (`resumed`). Rare in random sequences, and where `resumed` handling lives. */
  subPathCompletions: number;
  failures: number;
  nullSnapshots: number;
}

export function newParityReached(): ParityReached {
  return {
    comparisons: 0,
    midFlightComparisons: 0,
    swaps: 0,
    oldEngineEvents: 0,
    suspendsFromError: 0,
    subPaths: 0,
    subPathCompletions: 0,
    failures: 0,
    nullSnapshots: 0,
  };
}

const describeSnap = (s: PathSnapshot | null) =>
  s === null
    ? "null"
    : `${JSON.stringify(position(s))} ${s.status}${s.pending ? ` pending ${s.pending.phase}` : ""}`;

/** The top-level keys on which two snapshots differ, for a readable message. */
function differingKeys(a: PathSnapshot | null, b: PathSnapshot | null): string {
  if (a === null || b === null) return "";
  const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
  const diff = [...keys].filter(
    (k) =>
      !isDeepStrictEqual(
        (a as unknown as Record<string, unknown>)[k],
        (b as unknown as Record<string, unknown>)[k]
      )
  );
  return diff.length ? ` (differs in ${diff.join(", ")})` : "";
}

export async function runParityScenario(
  s: Scenario,
  makeDriver: () => ParityDriver,
  mode: ParityMode,
  reached: ParityReached
): Promise<string[]> {
  const violations: string[] = [];
  let engine: PathEngine | null = null;
  let inFlight = false;
  const driver = makeDriver();

  const compare = (where: string) => {
    if (!engine) return;
    const actual = engine.snapshot();
    const exposed: Record<string, PathSnapshot | null> = { read: driver.read(), ...driver.alsoExposed?.() };
    reached.comparisons++;
    if (inFlight) reached.midFlightComparisons++;
    if (actual === null) reached.nullSnapshots++;
    if (actual?.error) reached.failures++;
    if (actual && actual.nestingLevel > 0) reached.subPaths++;
    for (const [name, shown] of Object.entries(exposed)) {
      if (!isDeepStrictEqual(shown, actual)) {
        violations.push(
          `P1 at ${where}: adapter ${name} shows ${describeSnap(shown)}, engine has ${describeSnap(actual)}` +
            differingKeys(shown, actual)
        );
      }
    }
  };

  const { root, sub } = buildPaths(s, (where) => {
    if (mode === "sync") compare(where);
  });

  let unsubscribe = () => {};
  const watch = (e: PathEngine) => {
    unsubscribe();
    unsubscribe = e.subscribe((event) => {
      if (event.type === "resumed") reached.subPathCompletions++;
      if (mode === "sync") compare(`event ${event.type}`);
    });
  };

  try {
    engine = new PathEngine();
    await driver.mount(engine);
    watch(engine);
    compare("after mount");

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
    compare("after start");

    for (const action of s.actions) {
      if (action.kind === "swapEngine") {
        const old: PathEngine = engine;
        const next = new PathEngine();
        try {
          await next.start(root, { n: 0 });
        } catch {
          /* as above */
        }
        unsubscribe();
        await driver.swapEngine(next);
        engine = next;
        watch(next);
        await driver.flush();
        reached.swaps++;
        compare("after swapEngine");

        // An event from the old engine must not reach the adapter any more.
        if (old.snapshot()) {
          await driver.run(() => old.setData("n", 1000 + reached.swaps));
          await driver.flush();
          reached.oldEngineEvents++;
          compare("after an event on the old engine");
        }
        continue;
      }

      if (action.kind === "suspend" && engine.snapshot()?.status === "error") reached.suspendsFromError++;
      inFlight = true;
      const current = engine;
      await driver.run(() => perform(current, sub, action));
      inFlight = false;
      await driver.flush();
      compare(`after ${action.kind}`);
    }
  } finally {
    unsubscribe();
    driver.unmount();
  }
  return violations;
}

/**
 * The number of runs for a property: `PATHWRITE_PROPERTY_RUNS` overrides the
 * default (D5). P1 defaults to 500, not the 100 D5 proposed: a planted
 * "ignore resumed" defect in Vue was caught in 7 of 10 runs at 100 and 10 of
 * 10 at 500, because finishing a sub-path is rare in random sequences, and
 * 500 runs of all six adapters take about a second and a half.
 */
export function propertyRuns(defaultRuns: number): number {
  const fromEnv = Number(process.env.PATHWRITE_PROPERTY_RUNS);
  return Number.isFinite(fromEnv) && fromEnv > 0 ? fromEnv : defaultRuns;
}

/**
 * The P1 property for one adapter. Fails with the first few violations of the
 * smallest scenario fast-check shrinks to.
 */
export async function assertParity(
  makeDriver: () => ParityDriver,
  mode: ParityMode,
  reached: ParityReached,
  runs = propertyRuns(500)
): Promise<void> {
  await fc.assert(
    fc.asyncProperty(arbScenario({ swapEngine: true }), async (s) => {
      const violations = await runParityScenario(s, makeDriver, mode, reached);
      if (violations.length) throw new Error(violations.slice(0, 5).join("\n"));
    }),
    { numRuns: runs, examples: [[COMPLETING_SCENARIO]] }
  );
}
