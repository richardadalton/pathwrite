// @vitest-environment jsdom
import { createElement } from "react";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { render } from "@testing-library/react";
import type { RenderResult } from "@testing-library/react";
import type { PathDefinition, PathEngine } from "@daltonr/pathwrite-core";
import { captureExpectedConsole } from "#test-utils/console";
import {
  assertShellSafety,
  newShellReached,
  shellTimeout,
  SHELL_LABELS,
  STEP_ATTR,
} from "#test-utils/shell-safety";
import type { ShellDriver } from "#test-utils/shell-safety";
import { PathShell } from "../src/index";

/**
 * P2 for the React Native PathShell, rendered through the react-native stub (docs/proposals/adapter-parity.md).
 *
 * Runs without act(), the way an app runs: act() holds renders back until its
 * scope ends, which would hide the DOM mid-navigation, and flushing inside it
 * overlaps act() calls. So the act environment is off, and a flush waits for
 * React's scheduler to commit.
 */

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = false;
const settle = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

function reactNativeShellDriver(): ShellDriver {
  let view: RenderResult | null = null;
  let props: { path: PathDefinition; engine: PathEngine; steps: Record<string, unknown> } | null = null;
  const element = () =>
    createElement(PathShell, { ...props!, labels: SHELL_LABELS, autoStart: false } as never);
  return {
    async mount(engine, path, keys) {
      const steps = Object.fromEntries(keys.map((k) => [k, createElement("div", { [STEP_ATTR]: k }, k)]));
      props = { path, engine, steps };
      view = render(element());
      await settle();
    },
    root: () => view!.container,
    async flush() {
      await settle();
    },
    async swapEngine(engine) {
      props = { ...props!, engine };
      view!.rerender(element());
      await settle();
    },
    async run(action) {
      await action();
    },
    unmount: () => view?.unmount(),
  };
}

describe("PathShell (React Native) shell safety (P2)", () => {
  const reached = newShellReached();

  beforeEach(() => {
    captureExpectedConsole(["has an async shouldSkip", "Async guard detected on step"], ["warn", "error"]);
  });

  it(
    "renders the right content and controls for every generated state",
    async () => {
      await assertShellSafety(reactNativeShellDriver, reached);
    },
    shellTimeout()
  );

  afterAll(() => {
    // Precondition, asserted rather than assumed (D5).
    for (const [name, count] of Object.entries(reached)) {
      expect(count, `reached.${name}`).toBeGreaterThan(0);
    }
  });
});
