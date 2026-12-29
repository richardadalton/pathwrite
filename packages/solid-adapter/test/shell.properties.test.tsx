// @vitest-environment jsdom
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { createSignal } from "solid-js";
import { render } from "solid-js/web";
import type { PathEngine } from "@daltonr/pathwrite-core";
import { captureExpectedConsole } from "#test-utils/console";
import {
  assertShellSafety,
  newShellReached,
  shellTimeout,
  SHELL_LABELS,
  STEP_ATTR,
} from "#test-utils/shell-safety";
import type { ShellDriver } from "#test-utils/shell-safety";
import { PathShell } from "../src/index.js";

/** P2 for the Solid PathShell (docs/proposals/adapter-parity.md). */

const settle = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

function solidShellDriver(): ShellDriver {
  let container: HTMLElement | null = null;
  let dispose: (() => void) | null = null;
  let setEngine: ((e: PathEngine) => void) | null = null;
  return {
    async mount(engine, path, keys) {
      container = document.createElement("div");
      document.body.appendChild(container);
      const [current, set] = createSignal(engine, { equals: false });
      setEngine = (e) => set(() => e);
      const steps = Object.fromEntries(keys.map((k) => [k, () => <div {...{ [STEP_ATTR]: k }}>{k}</div>]));
      dispose = render(
        () => (
          <PathShell path={path} engine={current()} autoStart={false} steps={steps} labels={SHELL_LABELS} />
        ),
        container
      );
    },
    root: () => container!,
    async flush() {
      await settle();
    },
    async swapEngine(engine) {
      setEngine!(engine);
      await settle();
    },
    async run(action) {
      await action();
    },
    unmount: () => {
      dispose?.();
      container?.remove();
    },
  };
}

describe("PathShell (Solid) shell safety (P2)", () => {
  const reached = newShellReached();

  beforeEach(() => {
    captureExpectedConsole(["has an async shouldSkip", "Async guard detected on step"], ["warn", "error"]);
  });

  it(
    "renders the right content and controls for every generated state",
    async () => {
      await assertShellSafety(solidShellDriver, reached);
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
