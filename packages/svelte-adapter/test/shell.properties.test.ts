// @vitest-environment jsdom
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { flushSync, mount, unmount } from "svelte";
import type { Component } from "svelte";
import { captureExpectedConsole } from "#test-utils/console";
import { assertShellSafety, newShellReached, shellTimeout, SHELL_LABELS } from "#test-utils/shell-safety";
import type { ShellDriver } from "#test-utils/shell-safety";
import PathShell from "../src/PathShell.svelte";
import StepMarker from "./fixtures/StepMarker.svelte";
import { shellProps } from "./fixtures/shell-props.svelte";

/** P2 for the Svelte PathShell (docs/proposals/adapter-parity.md). */

/** A component rendering StepMarker for one key: the shell renders step components without props. */
const markerFor = (stepKey: string) =>
  ((anchor: unknown, props: Record<string, unknown>) =>
    (StepMarker as unknown as (a: unknown, p: Record<string, unknown>) => unknown)(anchor, {
      ...props,
      stepKey,
    })) as unknown as Component;

const settle = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

function svelteShellDriver(): ShellDriver {
  let target: HTMLElement | null = null;
  let instance: Record<string, unknown> | null = null;
  let props: ReturnType<typeof shellProps> | null = null;
  return {
    async mount(engine, path, keys) {
      target = document.createElement("div");
      document.body.appendChild(target);
      props = shellProps(engine, {
        path,
        autoStart: false,
        labels: SHELL_LABELS,
        steps: Object.fromEntries(keys.map((k) => [k, markerFor(k)])),
      });
      instance = mount(PathShell, { target, props });
      flushSync();
    },
    root: () => target!,
    async flush() {
      flushSync();
      await settle();
      flushSync();
    },
    async swapEngine(engine) {
      props!.engine = engine;
      flushSync();
    },
    async run(action) {
      await action();
    },
    unmount: () => {
      if (instance) unmount(instance);
      target?.remove();
    },
  };
}

describe("PathShell (Svelte) shell safety (P2)", () => {
  const reached = newShellReached();

  beforeEach(() => {
    captureExpectedConsole(["has an async shouldSkip", "Async guard detected on step"], ["warn", "error"]);
  });

  it(
    "renders the right content and controls for every generated state",
    async () => {
      await assertShellSafety(svelteShellDriver, reached);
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
