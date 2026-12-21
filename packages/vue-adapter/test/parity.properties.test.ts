import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { effectScope, nextTick, shallowRef } from "vue";
import type { EffectScope, ShallowRef } from "vue";
import type { PathEngine, PathSnapshot } from "@daltonr/pathwrite-core";
import { captureExpectedConsole } from "#test-utils/console";
import { assertParity, newParityReached } from "#test-utils/parity";
import type { ParityDriver } from "#test-utils/parity";
import { usePath } from "../src/index";

/**
 * P1 for the Vue usePath (docs/proposals/adapter-parity.md), in "sync" mode
 * (D1): the snapshot lives in a shallowRef, which can be read straight after a
 * write, so the hook is compared with the engine after every engine event and
 * at every await boundary inside hooks, without flushing. An engine swap goes
 * through Vue's watcher, so it is flushed with nextTick().
 */
function vueDriver(): ParityDriver {
  let scope: EffectScope | null = null;
  let engineRef: ShallowRef<PathEngine> | null = null;
  let path: ReturnType<typeof usePath> | null = null;
  return {
    async mount(engine) {
      scope = effectScope();
      engineRef = shallowRef(engine);
      const ref = engineRef;
      scope.run(() => {
        path = usePath({ engine: ref });
      });
    },
    read: () => path!.snapshot.value as PathSnapshot | null,
    async flush() {
      await nextTick();
    },
    async swapEngine(engine) {
      engineRef!.value = engine;
      await nextTick();
    },
    async run(action) {
      await action();
    },
    unmount: () => scope?.stop(),
  };
}

describe("usePath (Vue) parity with the engine (P1)", () => {
  const reached = newParityReached();

  beforeEach(() => {
    captureExpectedConsole(["has an async shouldSkip", "Async guard detected on step"]);
  });

  it("the exposed snapshot equals engine.snapshot() at every event and await boundary", async () => {
    await assertParity(vueDriver, "sync", reached);
  });

  afterAll(() => {
    expect(reached.midFlightComparisons).toBeGreaterThan(0);
    expect(reached.swaps).toBeGreaterThan(0);
    expect(reached.oldEngineEvents).toBeGreaterThan(0);
    expect(reached.suspendsFromError).toBeGreaterThan(0);
    expect(reached.subPaths).toBeGreaterThan(0);
    expect(reached.subPathCompletions).toBeGreaterThan(0);
    expect(reached.failures).toBeGreaterThan(0);
    expect(reached.nullSnapshots).toBeGreaterThan(0);
  });
});
