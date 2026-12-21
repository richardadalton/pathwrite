// @vitest-environment jsdom
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { createRoot, createSignal } from "solid-js";
import type { PathEngine } from "@daltonr/pathwrite-core";
import { captureExpectedConsole } from "#test-utils/console";
import { assertParity, newParityReached } from "#test-utils/parity";
import type { ParityDriver } from "#test-utils/parity";
import { usePath } from "../src/index.js";

/**
 * P1 for the Solid usePath (docs/proposals/adapter-parity.md), in "sync" mode
 * (D1): the snapshot is a signal, which can be read straight after a write, so
 * the hook is compared with the engine after every engine event and at every
 * await boundary inside hooks, without flushing. The engine is passed as an
 * accessor so a swap goes through Solid's own tracking.
 */
function solidDriver(): ParityDriver {
  let dispose: (() => void) | null = null;
  let setEngine: ((e: PathEngine) => void) | null = null;
  let path: ReturnType<typeof usePath> | null = null;
  return {
    async mount(engine) {
      createRoot((d) => {
        dispose = d;
        const [current, set] = createSignal(engine, { equals: false });
        setEngine = (e) => set(() => e);
        path = usePath({ engine: current });
      });
    },
    read: () => path!.snapshot(),
    async flush() {
      await Promise.resolve();
    },
    async swapEngine(engine) {
      setEngine!(engine);
      await Promise.resolve();
    },
    async run(action) {
      await action();
    },
    unmount: () => dispose?.(),
  };
}

describe("usePath (Solid) parity with the engine (P1)", () => {
  const reached = newParityReached();

  beforeEach(() => {
    captureExpectedConsole(["has an async shouldSkip", "Async guard detected on step"]);
  });

  it("the exposed snapshot equals engine.snapshot() at every event and await boundary", async () => {
    await assertParity(solidDriver, "sync", reached);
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
