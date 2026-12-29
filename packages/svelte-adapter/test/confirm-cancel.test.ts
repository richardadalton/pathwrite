// @vitest-environment jsdom
import { createRawSnippet, flushSync, mount, unmount } from "svelte";
import type { Component } from "svelte";
import type { PathSnapshot } from "@daltonr/pathwrite-core";
import { CONFIRM_STEP_KEYS, describeConfirmCancel } from "#test-utils/confirm-cancel-shell";
import type { ConfirmShellDriver } from "#test-utils/confirm-cancel-shell";
import { describeShellAccessibility } from "#test-utils/shell-accessibility";
import { describeShellFocus } from "#test-utils/shell-focus";
import { describeShellLabels } from "#test-utils/shell-labels";
import PathShell from "../src/PathShell.svelte";
import type { PathShellActions } from "../src/index.svelte";
import CancelStep from "./fixtures/CancelStep.svelte";
import { shellProps } from "./fixtures/shell-props.svelte";

const settle = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

/** CancelStep for one key: the shell renders step components without props. */
const stepFor = (stepKey: string) =>
  ((anchor: unknown, props: Record<string, unknown>) =>
    (CancelStep as unknown as (a: unknown, p: Record<string, unknown>) => unknown)(anchor, {
      ...props,
      stepKey,
    })) as unknown as Component;
const steps = Object.fromEntries(CONFIRM_STEP_KEYS.map((k) => [k, stepFor(k)]));

const footer = createRawSnippet<[PathSnapshot, PathShellActions]>((_snapshot, actions) => ({
  render: () => `<button type="button">FOOTER CANCEL</button>`,
  setup: (el) => {
    el.addEventListener("click", () => void actions().cancel());
  },
}));

function driver(): ConfirmShellDriver {
  let target: HTMLElement | null = null;
  let instance: Record<string, unknown> | null = null;
  let props: ReturnType<typeof shellProps> | null = null;
  return {
    async mount(engine, path, { customFooter, ...rest }) {
      target = document.createElement("div");
      document.body.appendChild(target);
      props = shellProps(engine, {
        path,
        autoStart: false,
        steps,
        ...rest,
        ...(customFooter ? { footer } : {}),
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
    unmount: () => {
      if (instance) unmount(instance);
      target?.remove();
    },
  };
}

describeConfirmCancel("Svelte", driver);
describeShellAccessibility("Svelte", driver);
describeShellLabels("Svelte", driver);
describeShellFocus("Svelte", driver);
