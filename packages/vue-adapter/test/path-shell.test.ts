// @vitest-environment jsdom
import { describe, expect, it, vi } from "vitest";
import { defineComponent, h, nextTick, shallowRef } from "vue";
import { mount, flushPromises, VueWrapper } from "@vue/test-utils";
import { PathData, PathDefinition, PathEngine, PathSnapshot, RestoreKeyValue } from "@daltonr/pathwrite-core";
import { PathShell, PathShellActions, usePathContext } from "../src/index";

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function threeStepPath(id = "test"): PathDefinition {
  return {
    id,
    steps: [
      { id: "step-a", title: "Step A" },
      { id: "step-b", title: "Step B" },
      { id: "step-c", title: "Step C" },
    ],
  };
}

function mountShell(props: Record<string, unknown> = {}) {
  const TestHost = defineComponent({
    setup() {
      return () =>
        h(
          PathShell,
          { path: threeStepPath(), ...props },
          {
            "test:step-a": () => h("div", "Content A"),
            "test:step-b": () => h("div", "Content B"),
            "test:step-c": () => h("div", "Content C"),
          }
        );
    },
  });
  return mount(TestHost, { attachTo: document.body });
}

async function settled(_wrapper?: VueWrapper) {
  await flushPromises();
  await nextTick();
  await flushPromises();
  await nextTick();
}

// ---------------------------------------------------------------------------
// Auto-start + rendering
// ---------------------------------------------------------------------------

describe("PathShell (Vue) — rendering", () => {
  it("auto-starts and renders the first step content", async () => {
    const wrapper = mountShell();
    await settled();
    expect(wrapper.text()).toContain("Content A");
    wrapper.unmount();
  });

  it("shows step labels in the progress header", async () => {
    const wrapper = mountShell();
    await settled();
    expect(wrapper.text()).toContain("Step A");
    expect(wrapper.text()).toContain("Step B");
    expect(wrapper.text()).toContain("Step C");
    wrapper.unmount();
  });

  it("shows Next button on first step", async () => {
    const wrapper = mountShell();
    await settled();
    expect(wrapper.find(".pw-shell__btn--next").text()).toBe("Next");
    wrapper.unmount();
  });

  it("does not show Back button on first step", async () => {
    const wrapper = mountShell();
    await settled();
    expect(wrapper.find(".pw-shell__btn--back").exists()).toBe(false);
    wrapper.unmount();
  });

  it("shows Cancel button by default", async () => {
    const wrapper = mountShell();
    await settled();
    expect(wrapper.find(".pw-shell__btn--cancel").exists()).toBe(true);
    wrapper.unmount();
  });

  it("hides Cancel button when hideCancel is true", async () => {
    const wrapper = mountShell({ hideCancel: true });
    await settled();
    expect(wrapper.find(".pw-shell__btn--cancel").exists()).toBe(false);
    wrapper.unmount();
  });

  it("hides progress when hideProgress is true", async () => {
    const wrapper = mountShell({ hideProgress: true });
    await settled();
    expect(wrapper.find(".pw-shell__header").exists()).toBe(false);
    wrapper.unmount();
  });

  it("hides progress automatically for a single-step path", async () => {
    const singleStepPath: PathDefinition = { id: "single", steps: [{ id: "only" }] };
    const TestHost = defineComponent({
      setup() {
        return () => h(PathShell, { path: singleStepPath }, { "single:only": () => h("div", "Only step") });
      },
    });
    const wrapper = mount(TestHost, { attachTo: document.body });
    await settled();
    expect(wrapper.find(".pw-shell__header").exists()).toBe(false);
    wrapper.unmount();
  });

  it("still shows progress for a multi-step path", async () => {
    const wrapper = mountShell();
    await settled();
    expect(wrapper.find(".pw-shell__header").exists()).toBe(true);
    wrapper.unmount();
  });

  it("still shows progress for a single-step sub-path (nestingLevel > 0)", async () => {
    const { PathEngine } = await import("@daltonr/pathwrite-core");
    const subPath: PathDefinition = { id: "sub", steps: [{ id: "sub-only", title: "Sub Step" }] };
    const parentPath: PathDefinition = { id: "parent", steps: [{ id: "parent-step" }] };
    const engine = new PathEngine();
    await engine.start(parentPath, {});
    await engine.startSubPath(subPath, {});

    const TestHost = defineComponent({
      setup() {
        return () =>
          h(PathShell, { path: subPath, engine }, { "sub:sub-only": () => h("div", "Sub content") });
      },
    });
    const wrapper = mount(TestHost, { attachTo: document.body });
    await settled();
    expect(wrapper.find(".pw-shell__header").exists()).toBe(true);
    wrapper.unmount();
  });

  it("renders root progress bar when a sub-path is active", async () => {
    const { PathEngine } = await import("@daltonr/pathwrite-core");
    const parentPath: PathDefinition = {
      id: "parent",
      steps: [
        { id: "p1", title: "Parent 1" },
        { id: "p2", title: "Parent 2" },
      ],
    };
    const subPath: PathDefinition = {
      id: "sub",
      steps: [
        { id: "s1", title: "Sub 1" },
        { id: "s2", title: "Sub 2" },
      ],
    };
    const engine = new PathEngine();
    await engine.start(parentPath, {});
    await engine.startSubPath(subPath, {});

    const TestHost = defineComponent({
      setup() {
        return () =>
          h(
            PathShell,
            { path: subPath, engine },
            {
              "sub:s1": () => h("div", "Sub step 1"),
              "sub:s2": () => h("div", "Sub step 2"),
            }
          );
      },
    });
    const wrapper = mount(TestHost, { attachTo: document.body });
    await settled();
    expect(wrapper.find(".pw-shell__root-progress").exists()).toBe(true);
    expect(wrapper.find(".pw-shell__header").exists()).toBe(true);
    wrapper.unmount();
  });

  it("does not render root progress bar at the top level", async () => {
    const wrapper = mountShell();
    await settled();
    expect(wrapper.find(".pw-shell__root-progress").exists()).toBe(false);
    wrapper.unmount();
  });
});

// ---------------------------------------------------------------------------
// restart() via component ref (expose)
// ---------------------------------------------------------------------------

describe("PathShell (Vue) — restart via component ref", () => {
  it("exposes restart() on the component instance", async () => {
    const wrapper = mount(PathShell, {
      attachTo: document.body,
      props: { path: threeStepPath() },
      slots: {
        "test:step-a": () => h("div", "Content A"),
        "test:step-b": () => h("div", "Content B"),
        "test:step-c": () => h("div", "Content C"),
      },
    });
    await settled();
    expect(typeof (wrapper.vm as any).restart).toBe("function");
    wrapper.unmount();
  });

  it("restarts the path from step 1 when restart() is called via the component ref", async () => {
    const wrapper = mount(PathShell, {
      attachTo: document.body,
      props: { path: threeStepPath() },
      slots: {
        "test:step-a": () => h("div", "Content A"),
        "test:step-b": () => h("div", "Content B"),
        "test:step-c": () => h("div", "Content C"),
      },
    });
    await settled();

    // Navigate to step B
    await wrapper.find(".pw-shell__btn--next").trigger("click");
    await settled();
    expect(wrapper.text()).toContain("Content B");

    // Restart via the component ref (simulating what shellRef.value.restart() does)
    await (wrapper.vm as any).restart();
    await settled();

    // Should be back at step A
    expect(wrapper.text()).toContain("Content A");
    expect(wrapper.text()).not.toContain("Content B");
    wrapper.unmount();
  });
});

// ---------------------------------------------------------------------------
// Navigation
// ---------------------------------------------------------------------------

describe("PathShell (Vue) — navigation", () => {
  it("advances to the next step when Next is clicked", async () => {
    const wrapper = mountShell();
    await settled();
    await wrapper.find(".pw-shell__btn--next").trigger("click");
    await settled();
    expect(wrapper.text()).toContain("Content B");
    expect(wrapper.text()).not.toContain("Content A");
    wrapper.unmount();
  });

  it("shows Previous button on the second step", async () => {
    const wrapper = mountShell();
    await settled();
    await wrapper.find(".pw-shell__btn--next").trigger("click");
    await settled();
    expect(wrapper.find(".pw-shell__btn--back").exists()).toBe(true);
    wrapper.unmount();
  });

  it("goes back when Previous is clicked", async () => {
    const wrapper = mountShell();
    await settled();
    await wrapper.find(".pw-shell__btn--next").trigger("click");
    await settled();
    await wrapper.find(".pw-shell__btn--back").trigger("click");
    await settled();
    expect(wrapper.text()).toContain("Content A");
    wrapper.unmount();
  });

  it("shows Complete on the last step", async () => {
    const wrapper = mountShell();
    await settled();
    await wrapper.find(".pw-shell__btn--next").trigger("click");
    await settled();
    await wrapper.find(".pw-shell__btn--next").trigger("click");
    await settled();
    expect(wrapper.find(".pw-shell__btn--next").text()).toBe("Complete");
    wrapper.unmount();
  });

  it("emits complete when Complete is clicked", async () => {
    const onComplete = vi.fn();
    const wrapper = mountShell({ onComplete });
    await settled();
    await wrapper.find(".pw-shell__btn--next").trigger("click");
    await settled();
    await wrapper.find(".pw-shell__btn--next").trigger("click");
    await settled();
    await wrapper.find(".pw-shell__btn--next").trigger("click");
    await settled();
    // Check the PathShell emitted 'complete'
    const shell = wrapper.findComponent(PathShell);
    expect(shell.emitted("complete")).toBeTruthy();
    wrapper.unmount();
  });

  it("emits cancel when Cancel is clicked", async () => {
    const wrapper = mountShell();
    await settled();
    await wrapper.find(".pw-shell__btn--cancel").trigger("click");
    await settled();
    const shell = wrapper.findComponent(PathShell);
    expect(shell.emitted("cancel")).toBeTruthy();
    wrapper.unmount();
  });
});

// ---------------------------------------------------------------------------
// restart via #footer slot actions
// ---------------------------------------------------------------------------

describe("PathShell (Vue) — restart via actions", () => {
  it("actions.restart() resets to step 1 from mid-flow via #footer slot", async () => {
    const TestHost = defineComponent({
      setup() {
        return () =>
          h(
            PathShell,
            { path: threeStepPath() },
            {
              "test:step-a": () => h("div", { "data-testid": "content-a" }, "Content A"),
              "test:step-b": () => h("div", { "data-testid": "content-b" }, "Content B"),
              "test:step-c": () => h("div", "Content C"),
              footer: ({ actions }: { snapshot: PathSnapshot; actions: PathShellActions }) =>
                h("div", [
                  h("button", { "data-testid": "footer-next", onClick: actions.next }, "Next"),
                  h("button", { "data-testid": "footer-restart", onClick: actions.restart }, "Restart"),
                ]),
            }
          );
      },
    });
    const wrapper = mount(TestHost, { attachTo: document.body });
    await settled();
    expect(wrapper.find("[data-testid='content-a']").exists()).toBe(true);

    await wrapper.find("[data-testid='footer-next']").trigger("click");
    await settled();
    expect(wrapper.find("[data-testid='content-b']").exists()).toBe(true);

    await wrapper.find("[data-testid='footer-restart']").trigger("click");
    await settled();
    expect(wrapper.find("[data-testid='content-a']").exists()).toBe(true);
    wrapper.unmount();
  });

  it("actions.restart() from the last step returns to step 1 without completing", async () => {
    const TestHost = defineComponent({
      setup() {
        return () =>
          h(
            PathShell,
            { path: threeStepPath() },
            {
              "test:step-a": () => h("div", { "data-testid": "content-a" }, "Content A"),
              "test:step-b": () => h("div", "Content B"),
              "test:step-c": () => h("div", { "data-testid": "content-c" }, "Content C"),
              footer: ({ actions }: { snapshot: PathSnapshot; actions: PathShellActions }) =>
                h("div", [
                  h("button", { "data-testid": "footer-next", onClick: actions.next }, "Next"),
                  h("button", { "data-testid": "footer-restart", onClick: actions.restart }, "Restart"),
                ]),
            }
          );
      },
    });
    const wrapper = mount(TestHost, { attachTo: document.body });
    await settled();

    // Advance to last step
    await wrapper.find("[data-testid='footer-next']").trigger("click");
    await settled();
    await wrapper.find("[data-testid='footer-next']").trigger("click");
    await settled();
    expect(wrapper.find("[data-testid='content-c']").exists()).toBe(true);

    // Restart before finishing
    await wrapper.find("[data-testid='footer-restart']").trigger("click");
    await settled();
    expect(wrapper.find("[data-testid='content-a']").exists()).toBe(true);
    wrapper.unmount();
  });
});

// ---------------------------------------------------------------------------
// Custom labels
// ---------------------------------------------------------------------------

describe("PathShell (Vue) — custom labels", () => {
  it("uses custom button labels", async () => {
    const wrapper = mountShell({
      labels: { back: "Prev", next: "Forward", cancel: "Abort" },
    });
    await settled();
    expect(wrapper.find(".pw-shell__btn--next").text()).toBe("Forward");
    expect(wrapper.find(".pw-shell__btn--cancel").text()).toBe("Abort");
    wrapper.unmount();
  });

  it("uses custom complete label on last step", async () => {
    const wrapper = mountShell({ labels: { complete: "Done" } });
    await settled();
    await wrapper.find(".pw-shell__btn--next").trigger("click");
    await settled();
    await wrapper.find(".pw-shell__btn--next").trigger("click");
    await settled();
    expect(wrapper.find(".pw-shell__btn--next").text()).toBe("Done");
    wrapper.unmount();
  });
});

// ---------------------------------------------------------------------------
// Progress indicator
// ---------------------------------------------------------------------------

describe("PathShell (Vue) — progress", () => {
  it("marks the first step as current and others as upcoming", async () => {
    const wrapper = mountShell();
    await settled();
    const steps = wrapper.findAll(".pw-shell__step");
    expect(steps.length).toBe(3);
    expect(steps[0].classes()).toContain("pw-shell__step--current");
    expect(steps[1].classes()).toContain("pw-shell__step--upcoming");
    expect(steps[2].classes()).toContain("pw-shell__step--upcoming");
    wrapper.unmount();
  });

  it("marks completed steps after navigation", async () => {
    const wrapper = mountShell();
    await settled();
    await wrapper.find(".pw-shell__btn--next").trigger("click");
    await settled();
    const steps = wrapper.findAll(".pw-shell__step");
    expect(steps[0].classes()).toContain("pw-shell__step--completed");
    expect(steps[1].classes()).toContain("pw-shell__step--current");
    wrapper.unmount();
  });

  it("shows a checkmark on completed steps", async () => {
    const wrapper = mountShell();
    await settled();
    await wrapper.find(".pw-shell__btn--next").trigger("click");
    await settled();
    const dots = wrapper.findAll(".pw-shell__step-dot");
    expect(dots[0].text()).toBe("✓");
    expect(dots[1].text()).toBe("2");
    wrapper.unmount();
  });
});

// ---------------------------------------------------------------------------
// autoStart = false
// ---------------------------------------------------------------------------

describe("PathShell (Vue) — autoStart false", () => {
  it("shows empty state with Start button when autoStart is false", async () => {
    const wrapper = mountShell({ autoStart: false });
    await settled();
    expect(wrapper.text()).toContain("No active path.");
    expect(wrapper.find(".pw-shell__start-btn").exists()).toBe(true);
    wrapper.unmount();
  });

  it("starts the path when Start button is clicked", async () => {
    const wrapper = mountShell({ autoStart: false });
    await settled();
    await wrapper.find(".pw-shell__start-btn").trigger("click");
    await settled();
    expect(wrapper.text()).toContain("Content A");
    wrapper.unmount();
  });
});

// ---------------------------------------------------------------------------
// Context sharing — usePathContext inside PathShell
// ---------------------------------------------------------------------------

describe("PathShell (Vue) — context sharing", () => {
  it("usePathContext returns snapshot inside a PathShell named slot", async () => {
    const StepChild = defineComponent({
      setup() {
        const { snapshot } = usePathContext();
        return () => h("span", { "data-testid": "ctx-step" }, snapshot.value?.stepId ?? "none");
      },
    });

    const TestHost = defineComponent({
      setup() {
        return () =>
          h(
            PathShell,
            { path: threeStepPath() },
            {
              "test:step-a": () => h(StepChild),
              "test:step-b": () => h("div", "B"),
              "test:step-c": () => h("div", "C"),
            }
          );
      },
    });

    const wrapper = mount(TestHost, { attachTo: document.body });
    await settled();
    expect(wrapper.find("[data-testid='ctx-step']").text()).toBe("step-a");
    wrapper.unmount();
  });

  it("usePathContext actions drive navigation from inside a named slot", async () => {
    const StepChild = defineComponent({
      setup() {
        const { next } = usePathContext();
        return () => h("button", { "data-testid": "inner-next", onClick: next }, "Inner Next");
      },
    });

    const TestHost = defineComponent({
      setup() {
        return () =>
          h(
            PathShell,
            { path: threeStepPath() },
            {
              "test:step-a": () => h(StepChild),
              "test:step-b": () => h("div", "Content B"),
              "test:step-c": () => h("div", "C"),
            }
          );
      },
    });

    const wrapper = mount(TestHost, { attachTo: document.body });
    await settled();
    await wrapper.find("[data-testid='inner-next']").trigger("click");
    await settled();
    expect(wrapper.text()).toContain("Content B");
    wrapper.unmount();
  });
});

// ---------------------------------------------------------------------------
// fieldErrors
// ---------------------------------------------------------------------------

describe("PathShell (Vue) — fieldErrors", () => {
  it("does not render messages before the user has attempted to proceed", async () => {
    const path: PathDefinition = {
      id: "p",
      steps: [
        {
          id: "step-a",
          title: "Step A",
          fieldErrors: () => ({ name: "Required", email: "Invalid email address" }),
        },
        { id: "step-b", title: "Step B" },
      ],
    };
    const TestHost = defineComponent({
      setup() {
        return () =>
          h(PathShell, { path }, { "p:step-a": () => h("div", "A"), "p:step-b": () => h("div", "B") });
      },
    });
    const wrapper = mount(TestHost, { attachTo: document.body });
    await settled();
    expect(wrapper.find(".pw-shell__validation").exists()).toBe(false);
    wrapper.unmount();
  });

  it("renders labeled messages after clicking Next when navigation is blocked", async () => {
    const path: PathDefinition = {
      id: "p",
      steps: [
        {
          id: "step-a",
          title: "Step A",
          fieldErrors: () => ({ name: "Required", email: "Invalid email address" }),
        },
        { id: "step-b", title: "Step B" },
      ],
    };
    const TestHost = defineComponent({
      setup() {
        return () =>
          h(
            PathShell,
            { path, validationDisplay: "summary" },
            { "p:step-a": () => h("div", "A"), "p:step-b": () => h("div", "B") }
          );
      },
    });
    const wrapper = mount(TestHost, { attachTo: document.body });
    await settled();
    await wrapper.find(".pw-shell__btn--next").trigger("click");
    await settled();
    expect(wrapper.text()).toContain("Name");
    expect(wrapper.text()).toContain("Required");
    expect(wrapper.text()).toContain("Email");
    expect(wrapper.text()).toContain("Invalid email address");
    wrapper.unmount();
  });

  it("does not render the validation list when fieldErrors is empty", async () => {
    const path: PathDefinition = {
      id: "p",
      steps: [{ id: "step-a", title: "Step A", fieldErrors: () => ({}) }],
    };
    const TestHost = defineComponent({
      setup() {
        return () => h(PathShell, { path }, { "p:step-a": () => h("div", "A") });
      },
    });
    const wrapper = mount(TestHost, { attachTo: document.body });
    await settled();
    await wrapper.find(".pw-shell__btn--next").trigger("click");
    await settled();
    expect(wrapper.find(".pw-shell__validation").exists()).toBe(false);
    wrapper.unmount();
  });

  it("resets hasAttemptedNext when navigating to a new step", async () => {
    const path: PathDefinition = {
      id: "p",
      steps: [
        {
          id: "step-a",
          title: "Step A",
          fieldErrors: () => ({ field: "Fill this in" }),
          canMoveNext: () => true,
        },
        { id: "step-b", title: "Step B", fieldErrors: () => ({ other: "Also required" }) },
      ],
    };
    const TestHost = defineComponent({
      setup() {
        return () =>
          h(PathShell, { path }, { "p:step-a": () => h("div", "A"), "p:step-b": () => h("div", "B") });
      },
    });
    const wrapper = mount(TestHost, { attachTo: document.body });
    await settled();
    await wrapper.find(".pw-shell__btn--next").trigger("click");
    await settled();
    expect(wrapper.text()).toContain("B");
    expect(wrapper.find(".pw-shell__validation").exists()).toBe(false);
    wrapper.unmount();
  });

  it("does not render a label span for the _ key", async () => {
    const path: PathDefinition = {
      id: "p",
      steps: [{ id: "step-a", title: "Step A", fieldErrors: () => ({ _: "Form-level error" }) }],
    };
    const TestHost = defineComponent({
      setup() {
        return () =>
          h(PathShell, { path, validationDisplay: "summary" }, { "p:step-a": () => h("div", "A") });
      },
    });
    const wrapper = mount(TestHost, { attachTo: document.body });
    await settled();
    await wrapper.find(".pw-shell__btn--next").trigger("click");
    await settled();
    expect(wrapper.find(".pw-shell__validation-label").exists()).toBe(false);
    expect(wrapper.text()).toContain("Form-level error");
    wrapper.unmount();
  });
});

// ---------------------------------------------------------------------------
// validateWhen already true at mount (review finding A3)
// ---------------------------------------------------------------------------

describe("PathShell (Vue) — validateWhen true at mount", () => {
  const path: PathDefinition = {
    id: "p",
    steps: [
      { id: "step-a", title: "Step A", fieldErrors: () => ({ name: "Required" }) },
      { id: "step-b", title: "Step B" },
    ],
  };

  it("shows the validation summary straight after mounting", async () => {
    const wrapper = mount(
      defineComponent({
        setup() {
          return () =>
            h(
              PathShell,
              { path, validateWhen: true, validationDisplay: "summary" },
              {
                "p:step-a": () => h("div", "A"),
                "p:step-b": () => h("div", "B"),
              }
            );
        },
      }),
      { attachTo: document.body }
    );
    await settled(wrapper);
    expect(wrapper.find(".pw-shell__validation").exists()).toBe(true);
    expect(wrapper.text()).toContain("Required");
    wrapper.unmount();
  });
});

// validateWhen is a render input (N6): the shell passes it to its step
// components as context.showErrors and reads it for its own summary. It never
// calls validate(), so nothing depends on when the engine starts.
describe("PathShell (Vue) — validateWhen is a render input", () => {
  const formPath: PathDefinition = {
    id: "p",
    steps: [
      { id: "step-a", title: "Step A", fieldErrors: () => ({ name: "Required" }) },
      { id: "step-b", title: "Step B" },
    ],
  };
  const StepA = defineComponent({
    setup() {
      const { showErrors } = usePathContext();
      return () => h("div", { "data-testid": "show" }, String(showErrors.value));
    },
  });
  function mountForm(props: Record<string, unknown>) {
    const vw = shallowRef(props.validateWhen as boolean);
    const wrapper = mount(
      defineComponent({
        setup() {
          return () =>
            h(
              PathShell,
              { path: formPath, validationDisplay: "summary", ...props, validateWhen: vw.value },
              { "p:step-a": () => h(StepA), "p:step-b": () => h("div", "B") }
            );
        },
      }),
      { attachTo: document.body }
    );
    return { wrapper, vw };
  }
  const show = (w: VueWrapper) => w.find('[data-testid="show"]').text();

  it("shows errors on an engine started after mount, without touching the engine", async () => {
    const engine = new PathEngine();
    const { wrapper } = mountForm({ engine, validateWhen: true });
    await engine.start(formPath);
    await settled(wrapper);

    expect(wrapper.text()).toContain("Required");
    expect(show(wrapper)).toBe("true");
    expect(engine.snapshot()!.hasValidated).toBe(false);
    wrapper.unmount();
  });

  it("hides the errors again when validateWhen goes false", async () => {
    const { wrapper, vw } = mountForm({ validateWhen: true });
    await settled(wrapper);
    expect(wrapper.text()).toContain("Required");

    vw.value = false;
    await settled(wrapper);
    expect(wrapper.text()).not.toContain("Required");
    expect(show(wrapper)).toBe("false");
    wrapper.unmount();
  });

  it("shows errors once the user attempts Next, with validateWhen false", async () => {
    const { wrapper } = mountForm({ validateWhen: false });
    await settled(wrapper);
    expect(show(wrapper)).toBe("false");
    await wrapper.find(".pw-shell__btn--next").trigger("click");
    await settled(wrapper);
    expect(show(wrapper)).toBe("true");
    expect(wrapper.text()).toContain("Required");
    wrapper.unmount();
  });
});

// ---------------------------------------------------------------------------
// restoreKey — remount restores without re-running hooks or losing state
// ---------------------------------------------------------------------------

describe("PathShell (Vue) — restoreKey remount fidelity", () => {
  it("a remounted inner shell resumes where it was: no hooks re-fire, attempted state survives", async () => {
    const leaveA = vi.fn();
    const enterA = vi.fn();
    const enterB = vi.fn();
    const inner: PathDefinition = {
      id: "inner",
      steps: [
        { id: "inner-a", onLeave: leaveA, onEnter: enterA },
        {
          id: "inner-b",
          onEnter: enterB,
          fieldErrors: ({ data }) => (data.city ? {} : { city: "City required" }),
        },
      ],
    };
    const outer: PathDefinition = { id: "outer", steps: [{ id: "host" }, { id: "after" }] };
    const InnerHost = defineComponent({
      setup() {
        return () =>
          h(
            PathShell,
            {
              path: inner,
              restoreKey: "inner",
              validationDisplay: "summary",
              labels: { next: "InnerNext", complete: "InnerComplete" },
            },
            {
              "inner:inner-a": () => h("div", "Inner Content A"),
              "inner:inner-b": () => h("div", "Inner Content B"),
            }
          );
      },
    });
    const wrapper = mount(
      defineComponent({
        setup() {
          return () =>
            h(
              PathShell,
              { path: outer, labels: { next: "OuterNext", back: "OuterBack" } },
              {
                "outer:host": () => h(InnerHost),
                "outer:after": () => h("div", "After"),
              }
            );
        },
      }),
      { attachTo: document.body }
    );
    await settled(wrapper);
    const click = async (label: string) => {
      const btn = wrapper.findAll("button").find((b) => b.text() === label);
      expect(btn, `button "${label}"`).toBeDefined();
      await btn!.trigger("click");
      await settled(wrapper);
    };
    expect(enterA).toHaveBeenCalledTimes(1);

    await click("InnerNext");
    expect(wrapper.text()).toContain("Inner Content B");
    await click("InnerComplete");
    expect(wrapper.text()).toContain("City required");

    await click("OuterNext");
    expect(wrapper.text()).toContain("After");
    expect(wrapper.text()).not.toContain("Inner Content B");
    await click("OuterBack");

    expect(wrapper.text()).toContain("Inner Content B");
    expect(wrapper.text()).toContain("City required");
    expect(enterA).toHaveBeenCalledTimes(1);
    expect(leaveA).toHaveBeenCalledTimes(1);
    expect(enterB).toHaveBeenCalledTimes(1);
    wrapper.unmount();
  });

  // The value under restoreKey is { data, serializedState } (N7).
  const twoTabs: PathDefinition = { id: "inner", steps: [{ id: "inner-a" }, { id: "inner-b" }] };
  const outerOne: PathDefinition = { id: "outer", steps: [{ id: "host" }] };
  const InnerA = defineComponent({
    setup() {
      const { snapshot } = usePathContext();
      return () => h("div", `Inner Content A ${String(snapshot.value.data.city)}`);
    },
  });
  async function mountNested(outerData: Record<string, unknown>) {
    let outerSnapshot: () => PathSnapshot | null = () => null;
    const Host = defineComponent({
      setup() {
        const outerCtx = usePathContext();
        outerSnapshot = () => outerCtx.snapshot.value as PathSnapshot;
        return () =>
          h(
            PathShell,
            {
              path: twoTabs,
              restoreKey: "inner",
              initialData: { city: "Fresh" },
              labels: { next: "InnerNext" },
            },
            { "inner:inner-a": () => h(InnerA), "inner:inner-b": () => h("div", "Inner Content B") }
          );
      },
    });
    const wrapper = mount(
      defineComponent({
        setup() {
          return () =>
            h(
              PathShell,
              { path: outerOne, hideFooter: true, initialData: outerData },
              { "outer:host": () => h(Host) }
            );
        },
      }),
      { attachTo: document.body }
    );
    await settled(wrapper);
    return { wrapper, outerSnapshot, stored: () => outerSnapshot()?.data.inner as RestoreKeyValue };
  }

  it("stores only the inner data and its serialized state under restoreKey, which is not an edit of the outer step", async () => {
    const { wrapper, outerSnapshot, stored } = await mountNested({});
    await wrapper
      .findAll("button")
      .find((b) => b.text() === "InnerNext")!
      .trigger("click");
    await settled(wrapper);
    expect(wrapper.text()).toContain("Inner Content B");
    expect(Object.keys(stored()).sort()).toEqual(["data", "serializedState"]);
    expect(stored().data).toEqual({ city: "Fresh" });
    expect(stored().serializedState.currentStepId).toBe("inner-b");
    expect(outerSnapshot()?.isDirty).toBe(false);
    wrapper.unmount();
  });

  it("starts the inner path fresh from a stored value without serializedState (written before 0.13)", async () => {
    const legacyEngine = new PathEngine();
    await legacyEngine.start(twoTabs, { city: "Old" });
    await legacyEngine.next();
    const { wrapper } = await mountNested({ inner: legacyEngine.snapshot() });
    expect(wrapper.text()).toContain("Inner Content A Fresh");
    expect(wrapper.text()).not.toContain("Inner Content B");
    wrapper.unmount();
  });
});

// ---------------------------------------------------------------------------
// A late engine prop is adopted (review: late `engine` prop ignored)
// ---------------------------------------------------------------------------

describe("PathShell (Vue) — late engine prop", () => {
  it("shows the empty state until the engine arrives, then renders and drives that engine", async () => {
    const started = new PathEngine();
    await started.start(threeStepPath(), { name: "restored" });
    const engineRef = shallowRef<PathEngine | undefined>(undefined);
    const wrapper = mount(
      defineComponent({
        setup() {
          return () =>
            h(
              PathShell,
              {
                path: threeStepPath(),
                autoStart: false,
                ...(engineRef.value ? { engine: engineRef.value } : {}),
              },
              {
                "test:step-a": () => h("div", "Content A"),
                "test:step-b": () => h("div", "Content B"),
                "test:step-c": () => h("div", "Content C"),
              }
            );
        },
      }),
      { attachTo: document.body }
    );
    await settled(wrapper);
    expect(wrapper.text()).toContain("No active path");

    engineRef.value = started;
    await settled(wrapper);
    expect(wrapper.text()).toContain("Content A");

    await wrapper.find(".pw-shell__btn--next").trigger("click");
    await settled(wrapper);
    expect(started.snapshot()?.stepId).toBe("step-b");
    expect(wrapper.text()).toContain("Content B");
    wrapper.unmount();
  });
});

// ---------------------------------------------------------------------------
// Step slot keys — `pathId:stepId`
// ---------------------------------------------------------------------------

describe("PathShell (Vue) — step slot keys", () => {
  it("renders each path's own slot when a parent and a sub-path share a step id", async () => {
    const parent: PathDefinition = { id: "parent", steps: [{ id: "details" }, { id: "review" }] };
    const sub: PathDefinition = { id: "sub", steps: [{ id: "details" }] };
    const engine = new PathEngine();
    await engine.start(parent, {});
    const wrapper = mount(
      defineComponent({
        setup() {
          return () =>
            h(
              PathShell,
              { path: parent, engine },
              {
                "parent:details": () => h("div", "Parent details"),
                "parent:review": () => h("div", "Parent review"),
                "sub:details": () => h("div", "Sub details"),
              }
            );
        },
      }),
      { attachTo: document.body }
    );
    await settled(wrapper);
    expect(wrapper.text()).toContain("Parent details");

    await engine.startSubPath(sub, {});
    await settled(wrapper);
    expect(wrapper.text()).toContain("Sub details");
    expect(wrapper.text()).not.toContain("Parent details");

    await engine.cancel();
    await settled(wrapper);
    expect(wrapper.text()).toContain("Parent details");
    expect(wrapper.text()).not.toContain("Sub details");
    wrapper.unmount();
  });

  it("keys a StepChoice by the selected inner step's id", async () => {
    const path: PathDefinition<{ kind: string }> = {
      id: "acct",
      steps: [
        {
          id: "form",
          select: ({ data }) => data.kind,
          steps: [{ id: "personal" }, { id: "business" }],
        },
      ],
    };
    const wrapper = mount(
      defineComponent({
        setup() {
          return () =>
            h(
              PathShell,
              { path, initialData: { kind: "business" } },
              {
                "acct:form": () => h("div", "Choice slot"),
                "acct:personal": () => h("div", "Personal form"),
                "acct:business": () => h("div", "Business form"),
              }
            );
        },
      }),
      { attachTo: document.body }
    );
    await settled(wrapper);
    expect(wrapper.text()).toContain("Business form");
    expect(wrapper.text()).not.toContain("Choice slot");
    wrapper.unmount();
  });
});

// ---------------------------------------------------------------------------
// Busy while a navigation is in flight (workstream 1): the shell reads
// snapshot.pending, because status stays "idle" until the navigation commits.
// ---------------------------------------------------------------------------

describe("PathShell — busy while a navigation is in flight", () => {
  it("disables Next and shows it loading until the navigation commits", async () => {
    let release!: () => void;
    const held: PathDefinition = {
      id: "held",
      steps: [
        {
          id: "a",
          title: "A",
          onLeave: () =>
            new Promise<void>((r) => {
              release = r;
            }),
        },
        { id: "b", title: "B" },
      ],
    };

    const wrapper = mount(PathShell, {
      props: { path: held },
      slots: { "held:a": () => h("div", "Content a"), "held:b": () => h("div", "Content b") },
    });
    await settled();
    const next = () => wrapper.find(".pw-shell__btn--next");
    expect(next().attributes("disabled")).toBeUndefined();

    await next().trigger("click");
    await settled();
    expect(next().attributes("disabled")).toBeDefined();
    expect(next().classes()).toContain("pw-shell__btn--loading");
    expect(wrapper.text()).toContain("Content a");

    release();
    await settled();
    expect(wrapper.text()).toContain("Content b");
    expect(next().attributes("disabled")).toBeUndefined();
    expect(next().classes()).not.toContain("pw-shell__btn--loading");
  });
});

describe("PathShell (Vue) — a changed services prop", () => {
  it("reaches steps already on screen, and steps shown later", async () => {
    const services = shallowRef({ name: "first" });
    const Step = defineComponent({
      setup() {
        const path = usePathContext<PathData, { name: string }>();
        return () => h("p", { class: "svc" }, path.services.name);
      },
    });
    const engine = new PathEngine();
    await engine.start(threeStepPath());
    const wrapper = mount(
      defineComponent({
        setup: () => () =>
          h(
            PathShell,
            { path: threeStepPath(), engine, services: services.value },
            { "test:step-a": () => h(Step), "test:step-b": () => h("div", [h(Step)]) }
          ),
      })
    );
    await settled();
    expect(wrapper.find(".svc").text()).toBe("first");

    services.value = { name: "second" };
    await settled();
    expect(wrapper.find(".svc").text()).toBe("second");

    await engine.next();
    await settled();
    expect(wrapper.find(".svc").text()).toBe("second");
  });
});

// ---------------------------------------------------------------------------
// restoreKey — a sub-path opened inside the nested shell (B-035)
// ---------------------------------------------------------------------------

describe("PathShell (Vue) — restoreKey with a sub-path", () => {
  const product: PathDefinition = { id: "product", steps: [{ id: "sku" }] };
  const details: PathDefinition = {
    id: "details",
    steps: [{ id: "form", onSubPathComplete: (_id, data) => ({ sku: data.sku }) }],
    subPaths: [product],
  };
  const outer: PathDefinition = { id: "outer", steps: [{ id: "host" }, { id: "after" }] };

  const Details = defineComponent({
    setup() {
      const { snapshot, startSubPath } = usePathContext();
      return () =>
        h("div", [
          `Details ${String(snapshot.value.data.name)} ${String(snapshot.value.data.sku)}`,
          h("button", { onClick: () => void startSubPath(product, { sku: "A1" }) }, "AddProduct"),
        ]);
    },
  });
  const Product = defineComponent({
    setup() {
      const { snapshot } = usePathContext();
      return () => h("div", `Product ${String(snapshot.value.data.sku)}`);
    },
  });
  const After = defineComponent({
    setup() {
      const { snapshot } = usePathContext();
      return () => h("div", `After ${JSON.stringify((snapshot.value.data.details as RestoreKeyValue).data)}`);
    },
  });
  const Host = () =>
    h(
      PathShell,
      { path: details, restoreKey: "details", initialData: { name: "Ted" }, labels: { next: "InnerNext" } },
      { "details:form": () => h(Details), "product:sku": () => h(Product) }
    );

  it("comes back to an unfinished sub-path, and keeps one finished just before leaving", async () => {
    const wrapper = mount(
      () =>
        h(
          PathShell,
          { path: outer, labels: { next: "OuterNext", back: "OuterBack" } },
          { "outer:host": () => h(Host), "outer:after": () => h(After) }
        ),
      { attachTo: document.body }
    );
    await settled(wrapper);
    const click = async (label: string) => {
      const button = wrapper.findAll("button").find((b) => b.text() === label);
      expect(button, `button "${label}"`).toBeDefined();
      await button!.trigger("click");
      await settled(wrapper);
    };

    await click("AddProduct");
    expect(wrapper.text()).toContain("Product A1");

    // Left half-way: the outer path reads the nested form's data, without the product.
    await click("OuterNext");
    expect(wrapper.text()).toContain('After {"name":"Ted"}');
    await click("OuterBack");
    expect(wrapper.text()).toContain("Product A1");

    await click("InnerNext");
    expect(wrapper.text()).toContain("Details Ted A1");
    // Left at once, before anything else changes.
    await click("OuterNext");
    expect(wrapper.text()).toContain('After {"name":"Ted","sku":"A1"}');
    await click("OuterBack");
    expect(wrapper.text()).toContain("Details Ted A1");
    wrapper.unmount();
  });
});

// The docs say that a custom header replaces the entire progress area.
describe("PathShell (Vue) — a custom header is the only progress shown", () => {
  const parent: PathDefinition = { id: "parent", steps: [{ id: "p1" }, { id: "p2" }] };
  const child: PathDefinition = { id: "child", steps: [{ id: "c1" }, { id: "c2" }] };
  async function inSubPath() {
    const engine = new PathEngine();
    await engine.start(parent, {});
    await engine.startSubPath(child, {});
    return engine;
  }
  async function finished() {
    const engine = new PathEngine();
    await engine.start(parent, {});
    await engine.next();
    await engine.next();
    return engine;
  }

  async function mountWith(engine: PathEngine) {
    const step = () => h("div");
    const slots = {
      header: () => h("div", { class: "custom-header" }),
      "parent:p1": step,
      "parent:p2": step,
      "child:c1": step,
      "child:c2": step,
    };
    const wrapper = mount(PathShell, { props: { path: parent, engine }, slots });
    await settled();
    return wrapper.element.parentElement!;
  }

  it("while a sub-path is open", async () => {
    const root = await mountWith(await inSubPath());
    expect(root.querySelectorAll(".custom-header")).toHaveLength(1);
    expect(root.querySelector(".pw-shell__root-progress, .pw-shell__header")).toBeNull();
  });

  it("when the path has finished", async () => {
    const root = await mountWith(await finished());
    expect(root.querySelectorAll(".custom-header")).toHaveLength(1);
    expect(root.querySelector(".pw-shell__root-progress, .pw-shell__header")).toBeNull();
  });
});
