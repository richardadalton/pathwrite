// @vitest-environment jsdom
import { createElement } from "react";
import { render } from "@testing-library/react";
import type { RenderResult } from "@testing-library/react";
import { CONFIRM_STEP_KEYS, describeConfirmCancel } from "#test-utils/confirm-cancel-shell";
import type { ConfirmShellDriver } from "#test-utils/confirm-cancel-shell";
import { describeShellAccessibility } from "#test-utils/shell-accessibility";
import { describeShellFocus } from "#test-utils/shell-focus";
import { describeShellLabels } from "#test-utils/shell-labels";
import { STEP_ATTR } from "#test-utils/shell-safety";
import { PathShell, usePathContext } from "../src/index";
import type { PathShellActions } from "../src/index";

// Without act(), the way an app runs: see shell.properties.test.ts.
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = false;
const settle = () => new Promise<void>((resolve) => setTimeout(resolve, 5));

function Step({ stepKey }: { stepKey: string }) {
  const { cancel } = usePathContext();
  return createElement(
    "div",
    { [STEP_ATTR]: stepKey },
    createElement("button", { type: "button", onClick: () => void cancel() }, "STEP CANCEL"),
    createElement("button", { type: "button", className: "pw-shell__btn--cancel" }, "DECOY")
  );
}
const steps = Object.fromEntries(CONFIRM_STEP_KEYS.map((k) => [k, createElement(Step, { stepKey: k })]));
const renderFooter = (_: unknown, actions: PathShellActions) =>
  createElement("button", { type: "button", onClick: () => void actions.cancel() }, "FOOTER CANCEL");

function driver(): ConfirmShellDriver {
  let view: RenderResult | null = null;
  let props: Record<string, unknown> = {};
  const element = () => createElement(PathShell, { ...props, steps, autoStart: false } as never);
  return {
    async mount(engine, path, { customFooter, ...rest }) {
      props = { path, engine, ...rest, ...(customFooter ? { renderFooter } : {}) };
      view = render(element());
      await settle();
    },
    root: () => view!.container,
    flush: settle,
    async swapEngine(engine) {
      props = { ...props, engine };
      view!.rerender(element());
      await settle();
    },
    unmount: () => view?.unmount(),
  };
}

describeConfirmCancel("React", driver);
describeShellAccessibility("React", driver);
describeShellLabels("React", driver);
describeShellFocus("React", driver);
