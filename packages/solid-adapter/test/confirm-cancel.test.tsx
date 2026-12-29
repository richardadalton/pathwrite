// @vitest-environment jsdom
import { createSignal } from "solid-js";
import { render } from "solid-js/web";
import type { PathEngine } from "@daltonr/pathwrite-core";
import { CONFIRM_STEP_KEYS, describeConfirmCancel } from "#test-utils/confirm-cancel-shell";
import type { ConfirmShellDriver } from "#test-utils/confirm-cancel-shell";
import { describeShellAccessibility } from "#test-utils/shell-accessibility";
import { describeShellFocus } from "#test-utils/shell-focus";
import { describeShellLabels } from "#test-utils/shell-labels";
import { STEP_ATTR } from "#test-utils/shell-safety";
import { PathShell, usePathContext } from "../src/index.js";

const settle = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

function Step(props: { stepKey: string }) {
  const { cancel } = usePathContext();
  return (
    <div {...{ [STEP_ATTR]: props.stepKey }}>
      <button type="button" onClick={() => void cancel()}>
        STEP CANCEL
      </button>
      <button type="button" class="pw-shell__btn--cancel">
        DECOY
      </button>
    </div>
  );
}
const steps = Object.fromEntries(CONFIRM_STEP_KEYS.map((k) => [k, () => <Step stepKey={k} />]));

function driver(): ConfirmShellDriver {
  let container: HTMLElement | null = null;
  let dispose: (() => void) | null = null;
  let setEngine: ((e: PathEngine) => void) | null = null;
  return {
    async mount(engine, path, { customFooter, ...rest }) {
      container = document.createElement("div");
      document.body.appendChild(container);
      const [current, set] = createSignal(engine, { equals: false });
      setEngine = (e) => set(() => e);
      dispose = render(
        () => (
          <PathShell
            path={path}
            engine={current()}
            autoStart={false}
            steps={steps}
            renderFooter={
              customFooter
                ? (_, actions) => (
                    <button type="button" onClick={() => void actions.cancel()}>
                      FOOTER CANCEL
                    </button>
                  )
                : undefined
            }
            {...rest}
          />
        ),
        container
      );
    },
    root: () => container!,
    flush: settle,
    async swapEngine(engine) {
      setEngine!(engine);
      await settle();
    },
    unmount: () => {
      dispose?.();
      container?.remove();
    },
  };
}

describeConfirmCancel("Solid", driver);
describeShellAccessibility("Solid", driver);
describeShellLabels("Solid", driver);
describeShellFocus("Solid", driver);
