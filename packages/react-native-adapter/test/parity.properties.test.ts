// @vitest-environment jsdom
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { act, renderHook } from "@testing-library/react";
import type { RenderHookResult } from "@testing-library/react";
import type { PathEngine } from "@daltonr/pathwrite-core";
import { captureExpectedConsole } from "#test-utils/console";
import { assertParity, newParityReached } from "#test-utils/parity";
import type { ParityDriver } from "#test-utils/parity";
import { usePath } from "../src/index";

/**
 * P1 for the React Native usePath (docs/proposals/adapter-parity.md). usePath is
 * a plain React hook, so this exercises real React; only the shell (P2) renders
 * through the react-native stub.
 *
 * Checked in "afterAction" mode (D1): React applies an update only when it
 * re-renders, so the hook is compared with the engine after each action has
 * run inside act() and flushed. This is weaker than the synchronous check the
 * other adapters get: a stale value visible only between renders, mid-action,
 * is not seen here.
 */

// React needs to know it is in a test environment for act() to flush.
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

type Hook = RenderHookResult<ReturnType<typeof usePath>, { engine: PathEngine }>;

function reactNativeDriver(): ParityDriver {
  let hook: Hook | null = null;
  return {
    async mount(engine) {
      hook = renderHook(({ engine }) => usePath({ engine }), { initialProps: { engine } });
    },
    read: () => hook!.result.current.snapshot,
    async flush() {
      await act(async () => {});
    },
    async swapEngine(engine) {
      await act(async () => hook!.rerender({ engine }));
    },
    async run(action) {
      await act(async () => {
        await action();
      });
    },
    unmount: () => hook?.unmount(),
  };
}

describe("usePath (React Native) parity with the engine (P1)", () => {
  const reached = newParityReached();

  beforeEach(() => {
    captureExpectedConsole(["has an async shouldSkip", "Async guard detected on step"]);
  });

  it("the exposed snapshot equals engine.snapshot() after every action", async () => {
    await assertParity(reactNativeDriver, "afterAction", reached);
  });

  afterAll(() => {
    // Precondition, asserted rather than assumed (D5).
    expect(reached.swaps).toBeGreaterThan(0);
    expect(reached.oldEngineEvents).toBeGreaterThan(0);
    expect(reached.suspendsFromError).toBeGreaterThan(0);
    expect(reached.subPaths).toBeGreaterThan(0);
    expect(reached.subPathCompletions).toBeGreaterThan(0);
    expect(reached.failures).toBeGreaterThan(0);
    expect(reached.nullSnapshots).toBeGreaterThan(0);
  });
});
