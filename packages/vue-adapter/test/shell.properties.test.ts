// @vitest-environment jsdom
import { h, nextTick } from "vue";
import { mount } from "@vue/test-utils";
import type { VueWrapper } from "@vue/test-utils";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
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

/** P2 for the Vue PathShell (docs/proposals/adapter-parity.md). */

const settle = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

function vueShellDriver(): ShellDriver {
  let wrapper: VueWrapper | null = null;
  return {
    async mount(engine, path, keys) {
      wrapper = mount(PathShell, {
        attachTo: document.body,
        props: { path, engine, autoStart: false, labels: SHELL_LABELS },
        slots: Object.fromEntries(keys.map((k) => [k, () => h("div", { [STEP_ATTR]: k }, k)])),
      }) as unknown as VueWrapper;
      await nextTick();
    },
    root: () => wrapper!.element.parentElement as HTMLElement,
    async flush() {
      await nextTick();
      await settle();
      await nextTick();
    },
    async swapEngine(engine) {
      await wrapper!.setProps({ engine });
    },
    async run(action) {
      await action();
    },
    unmount: () => wrapper?.unmount(),
  };
}

describe("PathShell (Vue) shell safety (P2)", () => {
  const reached = newShellReached();

  beforeEach(() => {
    captureExpectedConsole(["has an async shouldSkip", "Async guard detected on step"], ["warn", "error"]);
  });

  it(
    "renders the right content and controls for every generated state",
    async () => {
      await assertShellSafety(vueShellDriver, reached);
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
