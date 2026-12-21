// @vitest-environment jsdom
//
// jsdom matters: under the node environment the Svelte plugin compiles
// index.svelte.ts in server mode, where runes are plain variables.
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { flushSync } from "svelte";
import { captureExpectedConsole } from "#test-utils/console";
import { assertParity, newParityReached } from "#test-utils/parity";
import type { ParityDriver } from "#test-utils/parity";
import { engineBox } from "./fixtures/engine-box.svelte";

vi.mock("../src/PathShell.svelte", () => ({ default: {} }));

import { usePath } from "../src/index.svelte";

/**
 * P1 for the Svelte usePath (docs/proposals/adapter-parity.md), in "sync" mode
 * (D1): `$state.raw` can be read straight after a write, so the hook is
 * compared with the engine after every engine event and at every await
 * boundary inside hooks, without flushing. An engine swap goes through
 * Svelte's effect, so it is flushed with flushSync().
 */
function svelteDriver(): ParityDriver {
  let path: ReturnType<typeof usePath> | null = null;
  let box: ReturnType<typeof engineBox> | null = null;
  return {
    async mount(engine) {
      box = engineBox(engine);
      const b = box;
      path = usePath({
        get engine() {
          return b.engine;
        },
      });
    },
    read: () => path!.snapshot,
    async flush() {
      flushSync();
    },
    async swapEngine(engine) {
      box!.engine = engine;
      flushSync();
    },
    async run(action) {
      await action();
    },
    unmount: () => path?.destroy(),
  };
}

describe("usePath (Svelte) parity with the engine (P1)", () => {
  const reached = newParityReached();

  beforeEach(() => {
    captureExpectedConsole(["has an async shouldSkip", "Async guard detected on step"]);
  });

  it("the exposed snapshot equals engine.snapshot() at every event and await boundary", async () => {
    await assertParity(svelteDriver, "sync", reached);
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
