import { describe, it, expect, beforeEach } from "vitest";
import fc from "fast-check";
import { PathEngine, confirmThenCancel } from "@daltonr/pathwrite-core";
import { captureExpectedConsole } from "#test-utils/console";
import { arbAction, arbOverlapScenario, arbScenario, buildPaths, perform } from "#test-utils/scenarios";
import type { Action } from "#test-utils/scenarios";

/**
 * Properties behind confirming a cancel (docs/proposals/confirm-cancel.md).
 *
 *   R1  runId changes exactly when a run starts, is never reused, and is the
 *       parent's again when a sub-path ends
 *   R2  confirmThenCancel cancels a run only on a "yes" to the question about
 *       that run, does so whenever that run is active and settled, and never
 *       has two questions open about one run
 */

const RUNS = Number(process.env.CONFIRM_CANCEL_RUNS ?? 2000);
const TIMEOUT = 60_000;
const flush = () => new Promise<void>((resolve) => setImmediate(resolve));

beforeEach(() => {
  captureExpectedConsole(["has an async shouldSkip", "Async guard detected on step"]);
});

describe("run identity", () => {
  it(
    "R1: runId changes exactly when a run starts",
    async () => {
      const everSeen = new Set<number>();
      const reached = { restarts: 0, resets: 0, opened: 0, closed: 0, kept: 0 };
      await fc.assert(
        fc.asyncProperty(arbScenario(), async (scenario) => {
          const engine = new PathEngine();
          let resets = 0;
          engine.subscribe((e) => {
            if (e.type === "completed" && scenario.completionBehaviour === "reset") resets++;
          });
          const { root, sub } = buildPaths(scenario, () => {});
          const read = () => {
            const s = engine.snapshot();
            return s && { id: s.runId, level: s.nestingLevel };
          };
          const isNew = (id: number) => {
            expect(id).toEqual(expect.any(Number));
            expect(everSeen.has(id), `run ${id} was used before`).toBe(false);
            everSeen.add(id);
          };
          await engine.start(root, { n: 0 });
          let parent = read()!.id;
          isNew(parent);

          for (const action of scenario.actions) {
            const before = read();
            const resetsBefore = resets;
            await perform(engine, sub, action);
            const after = read();
            if (!after) continue;
            if (action.kind === "restart" || resets > resetsBefore) {
              reached[action.kind === "restart" ? "restarts" : "resets"]++;
              isNew(after.id);
              parent = after.id;
            } else if (after.level > before!.level) {
              reached.opened++;
              isNew(after.id);
            } else if (after.level < before!.level) {
              reached.closed++;
              expect(after.id).toBe(parent);
            } else {
              reached.kept++;
              expect(after.id).toBe(before!.id);
            }
          }
        }),
        { numRuns: RUNS }
      );
      for (const [what, n] of Object.entries(reached)) expect(n, `never reached: ${what}`).toBeGreaterThan(0);
    },
    TIMEOUT
  );
});

type Op =
  | { do: "call"; call: Action }
  | { do: "press" }
  | { do: "answer"; pick: number; yes: boolean }
  | { do: "release"; pick: number };

const arbOps = fc.array(
  fc.oneof(
    // Direct cancels are left out, so every cancel() seen is the helper's.
    {
      weight: 5,
      arbitrary: arbAction()
        .filter((a) => a.kind !== "cancel")
        .map((call) => ({ do: "call" as const, call })),
    },
    { weight: 4, arbitrary: fc.constant({ do: "press" as const }) },
    {
      weight: 4,
      arbitrary: fc.record({ do: fc.constant("answer" as const), pick: fc.nat(9), yes: fc.boolean() }),
    },
    { weight: 6, arbitrary: fc.nat(9).map((pick) => ({ do: "release" as const, pick })) }
  ),
  { minLength: 1, maxLength: 24, size: "max" }
) as fc.Arbitrary<Op[]>;

describe("confirmThenCancel", () => {
  it(
    "R2: a yes cancels the run it was about, and nothing else",
    async () => {
      const reached = { applied: 0, otherRun: 0, inFlight: 0, noes: 0, repeats: 0, unasked: 0 };
      await fc.assert(
        fc.asyncProperty(
          arbOverlapScenario(),
          fc.boolean(),
          fc.boolean(),
          arbOps,
          async (scenario, askRoot, askSub, ops) => {
            const paused: (() => void)[] = [];
            const built = buildPaths(
              scenario,
              () => {},
              () => new Promise<void>((r) => paused.push(r))
            );
            const root = { ...built.root, confirmCancel: askRoot ? "root?" : undefined };
            const sub = { ...built.sub, confirmCancel: askSub ? "sub?" : undefined };
            const engine = new PathEngine();

            // Recorded, not asserted, where they happen: an error thrown inside
            // cancel() or confirm() is swallowed by the code under test.
            const violations: string[] = [];
            /** Runs the helper may cancel right now. */
            const allowed = new Set<number>();
            const cancelled: number[] = [];
            const cancel = engine.cancel.bind(engine);
            engine.cancel = () => {
              const run = engine.snapshot()!.runId;
              if (!allowed.has(run)) violations.push(`cancelled run ${run} without a yes`);
              cancelled.push(run);
              return cancel();
            };
            const open: { run: number; answer: (yes: boolean) => void }[] = [];
            const confirm = (message: string, s: { runId: number; pathId: string }) => {
              if (message !== `${s.pathId}?`) violations.push(`asked "${message}" about ${s.pathId}`);
              if (open.some((q) => q.run === s.runId)) violations.push(`asked twice about run ${s.runId}`);
              return new Promise<boolean>((answer) => open.push({ run: s.runId, answer }));
            };

            void engine.start(root, { n: 0 }).catch(() => {});
            for (const op of ops) {
              const now = engine.snapshot();
              const canCancel = now !== null && now.pending === null && now.status !== "completed";
              if (op.do === "call") void perform(engine, sub, op.call);
              if (op.do === "release" && paused.length) paused.splice(op.pick % paused.length, 1)[0]();
              if (op.do === "press") {
                const [questions, cancels] = [open.length, cancelled.length];
                const asks = now?.confirmCancel !== undefined;
                const repeat = open.some((q) => q.run === now?.runId);
                if (now && !asks) allowed.add(now.runId);
                void confirmThenCancel(engine, confirm).catch(() => {});
                allowed.clear();
                expect(open.length - questions, "asks when it should").toBe(
                  canCancel && asks && !repeat ? 1 : 0
                );
                if (canCancel && !asks) {
                  expect(cancelled.length - cancels, "cancels at once with no question").toBe(1);
                  reached.unasked++;
                }
                if (repeat) reached.repeats++;
              }
              if (op.do === "answer" && open.length) {
                const { run, answer } = open.splice(op.pick % open.length, 1)[0];
                const applies = op.yes && canCancel && now.runId === run;
                const cancels = cancelled.length;
                if (op.yes) allowed.add(run);
                answer(op.yes);
                await flush();
                allowed.clear();
                if (applies) expect(cancelled.slice(cancels), "a yes is applied").toEqual([run]);
                if (!op.yes) reached.noes++;
                else if (applies) reached.applied++;
                else if (now && now.runId !== run) reached.otherRun++;
                else if (now?.pending) reached.inFlight++;
              }
              await flush();
              expect(violations).toEqual([]);
            }
          }
        ),
        { numRuns: RUNS }
      );
      for (const [what, n] of Object.entries(reached)) expect(n, `never reached: ${what}`).toBeGreaterThan(0);
    },
    TIMEOUT
  );
});
