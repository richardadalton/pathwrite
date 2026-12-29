// @vitest-environment jsdom
import { defineComponent, h, nextTick } from "vue";
import { mount } from "@vue/test-utils";
import type { VueWrapper } from "@vue/test-utils";
import { CONFIRM_STEP_KEYS, describeConfirmCancel } from "#test-utils/confirm-cancel-shell";
import type { ConfirmShellDriver } from "#test-utils/confirm-cancel-shell";
import { describeShellAccessibility } from "#test-utils/shell-accessibility";
import { describeShellFocus } from "#test-utils/shell-focus";
import { describeShellLabels } from "#test-utils/shell-labels";
import { STEP_ATTR } from "#test-utils/shell-safety";
import { PathShell, usePathContext } from "../src/index";
import type { PathShellActions } from "../src/index";

const settle = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

const Step = defineComponent({
  props: { stepKey: { type: String, required: true } },
  setup(props) {
    const { cancel } = usePathContext();
    return () =>
      h("div", { [STEP_ATTR]: props.stepKey }, [
        h("button", { type: "button", onClick: () => cancel() }, "STEP CANCEL"),
        h("button", { type: "button", class: "pw-shell__btn--cancel" }, "DECOY"),
      ]);
  },
});
const steps = Object.fromEntries(CONFIRM_STEP_KEYS.map((k) => [k, () => h(Step, { stepKey: k })]));
const footer = ({ actions }: { actions: PathShellActions }) =>
  h("button", { type: "button", onClick: () => actions.cancel() }, "FOOTER CANCEL");

function driver(): ConfirmShellDriver {
  let wrapper: VueWrapper | null = null;
  return {
    async mount(engine, path, { customFooter, ...rest }) {
      wrapper = mount(PathShell, {
        attachTo: document.body,
        props: { path, engine, autoStart: false, ...rest },
        slots: { ...steps, ...(customFooter ? { footer } : {}) },
      } as never) as unknown as VueWrapper;
      await nextTick();
    },
    root: () => wrapper!.element.parentElement as HTMLElement,
    async flush() {
      await settle();
      await nextTick();
    },
    async swapEngine(engine) {
      await wrapper!.setProps({ engine } as never);
    },
    unmount: () => wrapper?.unmount(),
  };
}

describeConfirmCancel("Vue", driver);
describeShellAccessibility("Vue", driver);
describeShellLabels("Vue", driver);
describeShellFocus("Vue", driver);
