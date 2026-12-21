import { afterAll, beforeEach, describe, expect, it } from "vitest";
import type { Subscription } from "rxjs";
import type { PathSnapshot } from "@daltonr/pathwrite-core";
import { captureExpectedConsole } from "#test-utils/console";
import { assertParity, newParityReached } from "#test-utils/parity";
import type { ParityDriver } from "#test-utils/parity";
import { PathFacade } from "../src/index";

/**
 * P1 for PathFacade (docs/proposals/adapter-parity.md), in "sync" mode (D1):
 * the facade exposes the snapshot both as a signal and as `state$`, and both
 * can be read straight after a write, so both are compared with the engine
 * after every engine event and at every await boundary inside hooks.
 */
function angularDriver(): ParityDriver {
  let facade: PathFacade | null = null;
  let latest: PathSnapshot | null = null;
  let sub: Subscription | null = null;
  return {
    async mount(engine) {
      facade = new PathFacade();
      facade.adoptEngine(engine);
      sub = facade.state$.subscribe((s) => (latest = s));
    },
    read: () => facade!.snapshot(),
    alsoExposed: () => ({ state$: latest }),
    async flush() {},
    async swapEngine(engine) {
      facade!.adoptEngine(engine);
    },
    async run(action) {
      await action();
    },
    unmount: () => {
      sub?.unsubscribe();
      facade?.ngOnDestroy();
    },
  };
}

describe("PathFacade parity with the engine (P1)", () => {
  const reached = newParityReached();

  beforeEach(() => {
    captureExpectedConsole(["has an async shouldSkip", "Async guard detected on step"]);
  });

  it("the signal and state$ equal engine.snapshot() at every event and await boundary", async () => {
    await assertParity(angularDriver, "sync", reached);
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
