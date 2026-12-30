// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render } from "solid-js/web";
import { PathShell, usePathContext } from "../src/index.js";
import { createEffect, createMemo, createRoot, createSignal } from "solid-js";
import { PathEngine } from "@daltonr/pathwrite-core";
import type { PathData, PathDefinition, PathSnapshot, RestoreKeyValue } from "@daltonr/pathwrite-core";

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

const singleStepPath: PathDefinition = {
  id: "single",
  steps: [{ id: "only" }],
};

let container: HTMLDivElement;
let dispose: (() => void) | undefined;

beforeEach(() => {
  container = document.createElement("div");
  document.body.appendChild(container);
});

afterEach(() => {
  dispose?.();
  dispose = undefined;
  container.remove();
});

/** Flush onMount and any pending async work. */
async function tick() {
  await new Promise<void>((resolve) => setTimeout(resolve, 0));
}

function mountShell(props: Record<string, unknown> = {}) {
  dispose = render(
    () => (
      <PathShell
        path={threeStepPath()}
        steps={{
          "test:step-a": () => <div>Content A</div>,
          "test:step-b": () => <div>Content B</div>,
          "test:step-c": () => <div>Content C</div>,
        }}
        {...(props as any)}
      />
    ),
    container
  );
}

// ---------------------------------------------------------------------------
// Rendering
// ---------------------------------------------------------------------------

describe("PathShell (Solid) — rendering", () => {
  it("auto-starts and renders the first step content", async () => {
    mountShell();
    await tick();
    expect(container.textContent).toContain("Content A");
  });

  it("shows step labels in the progress header", async () => {
    mountShell();
    await tick();
    expect(container.textContent).toContain("Step A");
    expect(container.textContent).toContain("Step B");
    expect(container.textContent).toContain("Step C");
  });

  it("shows Next button on first step", async () => {
    mountShell();
    await tick();
    expect(container.querySelector(".pw-shell__btn--next")?.textContent).toBe("Next");
  });

  it("does not show Back button on first step", async () => {
    mountShell();
    await tick();
    expect(container.querySelector(".pw-shell__btn--back")).toBeNull();
  });

  it("shows Cancel button by default", async () => {
    mountShell();
    await tick();
    expect(container.querySelector(".pw-shell__btn--cancel")).not.toBeNull();
  });

  it("hides Cancel button when hideCancel is true", async () => {
    mountShell({ hideCancel: true });
    await tick();
    expect(container.querySelector(".pw-shell__btn--cancel")).toBeNull();
  });

  it("hides progress when hideProgress is true", async () => {
    mountShell({ hideProgress: true });
    await tick();
    expect(container.querySelector(".pw-shell__header")).toBeNull();
  });

  it("hides progress automatically for a single-step path", async () => {
    dispose = render(
      () => <PathShell path={singleStepPath} steps={{ "single:only": () => <div>Only step</div> }} />,
      container
    );
    await tick();
    expect(container.querySelector(".pw-shell__header")).toBeNull();
  });

  it("shows progress for a multi-step path", async () => {
    mountShell();
    await tick();
    expect(container.querySelector(".pw-shell__header")).not.toBeNull();
  });

  it("renders empty state before start when autoStart is false", async () => {
    mountShell({ autoStart: false });
    await tick();
    expect(container.querySelector(".pw-shell__empty")).not.toBeNull();
  });

  it("shows Complete label on the last step", async () => {
    dispose = render(
      () => <PathShell path={singleStepPath} steps={{ "single:only": () => <div>Only step</div> }} />,
      container
    );
    await tick();
    expect(container.querySelector(".pw-shell__btn--next")?.textContent).toBe("Complete");
  });

  it("applies custom nextLabel", async () => {
    mountShell({ labels: { next: "Continue" } });
    await tick();
    expect(container.querySelector(".pw-shell__btn--next")?.textContent).toBe("Continue");
  });

  it("hides footer when hideFooter is true", async () => {
    mountShell({ hideFooter: true });
    await tick();
    expect(container.querySelector(".pw-shell__footer")).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// Navigation
// ---------------------------------------------------------------------------

describe("PathShell (Solid) — navigation", () => {
  it("advances to the next step on Next click", async () => {
    mountShell();
    await tick();
    expect(container.textContent).toContain("Content A");
    (container.querySelector(".pw-shell__btn--next") as HTMLButtonElement).click();
    await tick();
    expect(container.textContent).toContain("Content B");
  });

  it("goes back on Back click", async () => {
    mountShell();
    await tick();
    (container.querySelector(".pw-shell__btn--next") as HTMLButtonElement).click();
    await tick();
    expect(container.textContent).toContain("Content B");
    (container.querySelector(".pw-shell__btn--back") as HTMLButtonElement).click();
    await tick();
    expect(container.textContent).toContain("Content A");
  });

  it("shows Back button on second step", async () => {
    mountShell();
    await tick();
    (container.querySelector(".pw-shell__btn--next") as HTMLButtonElement).click();
    await tick();
    expect(container.querySelector(".pw-shell__btn--back")).not.toBeNull();
  });

  it("clears the shell on Cancel click", async () => {
    mountShell();
    await tick();
    (container.querySelector(".pw-shell__btn--cancel") as HTMLButtonElement).click();
    await tick();
    expect(container.querySelector(".pw-shell__empty")).not.toBeNull();
  });

  it("calls onComplete when path completes", async () => {
    const onComplete = vi.fn();
    dispose = render(
      () => (
        <PathShell
          path={singleStepPath}
          steps={{ "single:only": () => <div>Only step</div> }}
          onComplete={onComplete}
        />
      ),
      container
    );
    await tick();
    (container.querySelector(".pw-shell__btn--next") as HTMLButtonElement).click();
    await tick();
    expect(onComplete).toHaveBeenCalledOnce();
  });

  it("calls onCancel when path is cancelled", async () => {
    const onCancel = vi.fn();
    mountShell({ onCancel });
    await tick();
    (container.querySelector(".pw-shell__btn--cancel") as HTMLButtonElement).click();
    await tick();
    expect(onCancel).toHaveBeenCalledOnce();
  });
});

// ---------------------------------------------------------------------------
// Validation display
// ---------------------------------------------------------------------------

describe("PathShell (Solid) — validation", () => {
  const guardedPath: PathDefinition = {
    id: "guarded",
    steps: [
      {
        id: "form",
        title: "Form",
        fieldErrors: ({ data }) => (data.name ? {} : { name: "Name is required." }),
      },
      { id: "review", title: "Review" },
    ],
  };

  it("does not show validation summary before Next is clicked", async () => {
    dispose = render(
      () => (
        <PathShell
          path={guardedPath}
          steps={{ "guarded:form": () => <div />, "guarded:review": () => <div /> }}
        />
      ),
      container
    );
    await tick();
    expect(container.querySelector(".pw-shell__validation")).toBeNull();
  });

  it("shows validation summary after Next is clicked on an invalid step", async () => {
    dispose = render(
      () => (
        <PathShell
          path={guardedPath}
          initialData={{ name: "" }}
          steps={{ "guarded:form": () => <div />, "guarded:review": () => <div /> }}
        />
      ),
      container
    );
    await tick();
    (container.querySelector(".pw-shell__btn--next") as HTMLButtonElement).click();
    await tick();
    expect(container.querySelector(".pw-shell__validation")).not.toBeNull();
    expect(container.textContent).toContain("Name is required.");
  });

  it("suppresses summary when validationDisplay is inline", async () => {
    dispose = render(
      () => (
        <PathShell
          path={guardedPath}
          initialData={{ name: "" }}
          validationDisplay="inline"
          steps={{ "guarded:form": () => <div />, "guarded:review": () => <div /> }}
        />
      ),
      container
    );
    await tick();
    (container.querySelector(".pw-shell__btn--next") as HTMLButtonElement).click();
    await tick();
    expect(container.querySelector(".pw-shell__validation")).toBeNull();
  });

  it("shows validation summary when validateWhen becomes true", async () => {
    // Use a reactive signal for validateWhen
    const { createSignal } = await import("solid-js");
    const [vw, setVw] = createSignal(false);

    dispose = render(
      () => (
        <PathShell
          path={guardedPath}
          initialData={{ name: "" }}
          validateWhen={vw()}
          steps={{ "guarded:form": () => <div />, "guarded:review": () => <div /> }}
        />
      ),
      container
    );
    await tick();
    expect(container.querySelector(".pw-shell__validation")).toBeNull();
    setVw(true);
    await tick();
    expect(container.querySelector(".pw-shell__validation")).not.toBeNull();
  });
});

// ---------------------------------------------------------------------------
// Footer layout
// ---------------------------------------------------------------------------

describe("PathShell (Solid) — footer layout", () => {
  it("uses form layout for single-step path (Cancel left, no Back)", async () => {
    dispose = render(
      () => <PathShell path={singleStepPath} steps={{ "single:only": () => <div /> }} />,
      container
    );
    await tick();
    const footer = container.querySelector(".pw-shell__footer")!;
    expect(footer.querySelector(".pw-shell__footer-left .pw-shell__btn--cancel")).not.toBeNull();
    expect(footer.querySelector(".pw-shell__btn--back")).toBeNull();
  });

  it("uses wizard layout for multi-step path (Cancel right)", async () => {
    mountShell();
    await tick();
    const footer = container.querySelector(".pw-shell__footer")!;
    expect(footer.querySelector(".pw-shell__footer-right .pw-shell__btn--cancel")).not.toBeNull();
  });

  it("explicit layout=wizard overrides auto", async () => {
    dispose = render(
      () => <PathShell path={singleStepPath} layout="wizard" steps={{ "single:only": () => <div /> }} />,
      container
    );
    await tick();
    const footer = container.querySelector(".pw-shell__footer")!;
    expect(footer.querySelector(".pw-shell__footer-right .pw-shell__btn--cancel")).not.toBeNull();
  });

  it("layout=tabs hides both the progress header and footer", async () => {
    mountShell({ layout: "tabs" });
    await tick();
    expect(container.querySelector(".pw-shell__header")).toBeNull();
    expect(container.querySelector(".pw-shell__footer")).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// usePathContext
// ---------------------------------------------------------------------------

describe("PathShell (Solid) — usePathContext", () => {
  it("provides snapshot to step components via context", async () => {
    let capturedStepId: string | undefined;

    function StepA() {
      const { snapshot } = usePathContext();
      capturedStepId = snapshot()?.stepId;
      return <div>Step A content</div>;
    }

    dispose = render(
      () => (
        <PathShell
          path={threeStepPath()}
          steps={{
            "test:step-a": () => <StepA />,
            "test:step-b": () => <div />,
            "test:step-c": () => <div />,
          }}
        />
      ),
      container
    );
    await tick();
    expect(capturedStepId).toBe("step-a");
  });

  it("throws when usePathContext is called outside PathShell", () => {
    expect(() => {
      createRoot(() => usePathContext());
    }).toThrow("usePathContext must be used within a PathShell");
  });
});

// ---------------------------------------------------------------------------
// Events
// ---------------------------------------------------------------------------

describe("PathShell (Solid) — events", () => {
  it("calls onEvent for every engine event", async () => {
    const onEvent = vi.fn();
    mountShell({ onEvent });
    await tick();
    expect(onEvent).toHaveBeenCalled();
  });
});

// ---------------------------------------------------------------------------
// Step component identity across engine events (review finding A1)
// ---------------------------------------------------------------------------

describe("PathShell (Solid) — step component identity across engine events", () => {
  function typeInto(input: HTMLInputElement, value: string) {
    input.value = value;
    input.dispatchEvent(new Event("input", { bubbles: true }));
  }

  /** A step wired the way the Solid demos wire inputs: value from the
   *  context snapshot, onInput → setData. */
  function makeNameStep(onMount: () => void) {
    return function NameStep() {
      onMount();
      const ctx = usePathContext();
      return (
        <input
          id="name"
          type="text"
          value={(ctx.snapshot()?.data.name as string) ?? ""}
          onInput={(e) => ctx.setData("name", e.currentTarget.value)}
        />
      );
    };
  }

  const namePath: PathDefinition = {
    id: "name",
    steps: [{ id: "name" }, { id: "done" }],
  };

  it("keeps the same input element (and its focus) while the user types", async () => {
    const mounted = vi.fn();
    const NameStep = makeNameStep(mounted);

    dispose = render(
      () => (
        <PathShell path={namePath} steps={{ "name:name": () => <NameStep />, "name:done": () => <div /> }} />
      ),
      container
    );
    await tick();

    const input = container.querySelector("input#name") as HTMLInputElement;
    expect(input).not.toBeNull();
    // start() emits an "entering" and then an "idle" snapshot — one mount, not two.
    expect(mounted).toHaveBeenCalledTimes(1);
    const mountsAfterStart = mounted.mock.calls.length;

    input.focus();
    expect(document.activeElement).toBe(input);

    typeInto(input, "A");
    await tick();
    typeInto(container.querySelector("input#name") as HTMLInputElement, "Al");
    await tick();
    typeInto(container.querySelector("input#name") as HTMLInputElement, "Ali");
    await tick();

    // The data flowed through the engine...
    expect((container.querySelector("input#name") as HTMLInputElement).value).toBe("Ali");
    // ...without the step being torn down and re-created on each keystroke.
    expect(container.querySelector("input#name")).toBe(input);
    expect(document.activeElement).toBe(input);
    expect(mounted.mock.calls.length - mountsAfterStart).toBe(0);
  });

  it("does not remount the step for engine events that leave the step unchanged", async () => {
    const mounted = vi.fn();
    const NameStep = makeNameStep(mounted);
    let ctx!: ReturnType<typeof usePathContext>;

    function Probe() {
      ctx = usePathContext();
      return null;
    }

    dispose = render(
      () => (
        <PathShell
          path={namePath}
          steps={{
            "name:name": () => (
              <>
                <Probe />
                <NameStep />
              </>
            ),
            "name:done": () => <div />,
          }}
        />
      ),
      container
    );
    await tick();
    const input = container.querySelector("input#name");
    const mountsAfterStart = mounted.mock.calls.length;

    // Events that do not change the current step: setData, validate, resetStep.
    await ctx.setData("name", "x");
    await tick();
    ctx.validate();
    await tick();
    await ctx.resetStep();
    await tick();

    expect(mounted.mock.calls.length - mountsAfterStart).toBe(0);
    expect(container.querySelector("input#name")).toBe(input);
  });

  it("does mount a new component when the step actually changes", async () => {
    const mounted = vi.fn();
    const NameStep = makeNameStep(mounted);
    const doneMounted = vi.fn();

    dispose = render(
      () => (
        <PathShell
          path={namePath}
          steps={{
            "name:name": () => <NameStep />,
            "name:done": () => {
              doneMounted();
              return <div>Done</div>;
            },
          }}
        />
      ),
      container
    );
    await tick();
    const mountsAfterStart = mounted.mock.calls.length;
    (container.querySelector(".pw-shell__btn--next") as HTMLButtonElement).click();
    await tick();

    expect(container.textContent).toContain("Done");
    // The old step must not be re-created for the "validating" / "leaving"
    // events on the way out, and the new step is created exactly once.
    expect(mounted.mock.calls.length - mountsAfterStart).toBe(0);
    expect(doneMounted).toHaveBeenCalledTimes(1);
  });
});

describe("PathShell (Solid) — a step reads live state with usePathContext()", () => {
  it("calls the render function with nothing, and shows new data without re-creating the step", async () => {
    const mounted = vi.fn();
    const planStep = vi.fn(() => <PlanStep />);
    let ctx!: ReturnType<typeof usePathContext>;

    function PlanStep() {
      mounted();
      ctx = usePathContext();
      const plan = () => (ctx.snapshot().data.plan as string) ?? "none";
      const errors = () => Object.keys(ctx.snapshot().fieldErrors).length;
      return (
        <p id="plan">
          {plan()} / {errors()} / {String(ctx.snapshot().hasAttemptedNext)}
        </p>
      );
    }

    dispose = render(
      () => (
        <PathShell
          path={{
            id: "sub",
            steps: [
              { id: "plan", fieldErrors: ({ data }) => (data.plan ? {} : { plan: "pick one" }) },
              { id: "pay" },
            ],
          }}
          steps={{ "sub:plan": planStep, "sub:pay": () => <div /> }}
        />
      ),
      container
    );
    await tick();
    const p = container.querySelector("p#plan")!;
    expect(p.textContent).toBe("none / 1 / false");

    (container.querySelector(".pw-shell__btn--next") as HTMLButtonElement).click();
    await tick();
    expect(p.textContent).toBe("none / 1 / true");

    await ctx.setData("plan", "pro");
    await tick();
    expect(container.querySelector("p#plan")).toBe(p);
    expect(p.textContent).toBe("pro / 0 / true");
    expect(mounted).toHaveBeenCalledTimes(1);
    expect(planStep.mock.calls).toEqual([[]]);
  });

  it("removes the step before it can read a snapshot that is gone", async () => {
    let ctx!: ReturnType<typeof usePathContext>;
    const read = vi.fn();

    function PlanStep() {
      ctx = usePathContext();
      const data = createMemo(() => ctx.snapshot().data);
      createEffect(() => read(data().plan, ctx.snapshot().stepId));
      return <p id="plan">{data().plan as string}</p>;
    }

    dispose = render(
      () => (
        <PathShell
          path={{ id: "sub", steps: [{ id: "plan" }] }}
          initialData={{ plan: "pro" }}
          steps={{ "sub:plan": () => <PlanStep /> }}
        />
      ),
      container
    );
    await tick();
    expect(read).toHaveBeenLastCalledWith("pro", "plan");

    await ctx.cancel();
    await tick();
    expect(ctx.snapshot()).toBeNull();
    expect(container.querySelector("#plan")).toBeNull();
    expect(container.textContent).toContain("No active path");
  });

  it("a sub-path step with the same id as the parent's step renders its own template", async () => {
    const parentMounted = vi.fn();
    const subMounted = vi.fn();
    let ctx!: ReturnType<typeof usePathContext>;

    function ParentDetails() {
      ctx = usePathContext();
      parentMounted();
      return <div>Parent details</div>;
    }

    function ChildDetails() {
      ctx = usePathContext();
      subMounted();
      return <div>Child details</div>;
    }

    dispose = render(
      () => (
        <PathShell
          path={{ id: "parent", steps: [{ id: "details" }, { id: "end" }] }}
          steps={{
            "parent:details": () => <ParentDetails />,
            "parent:end": () => <div />,
            "child:details": () => <ChildDetails />,
          }}
        />
      ),
      container
    );
    await tick();
    expect(container.textContent).toContain("Parent details");
    expect(parentMounted).toHaveBeenCalledTimes(1);

    await ctx.startSubPath({ id: "child", steps: [{ id: "details" }] });
    await tick();
    expect(container.textContent).toContain("Child details");
    expect(container.textContent).not.toContain("Parent details");
    expect(subMounted).toHaveBeenCalledTimes(1);

    await ctx.next(); // completes the sub-path, resumes the parent
    await tick();
    expect(container.textContent).toContain("Parent details");
    expect(container.textContent).not.toContain("Child details");
    expect(parentMounted).toHaveBeenCalledTimes(2);
  });
});

// ---------------------------------------------------------------------------
// validateWhen already true at mount (review finding A3)
// ---------------------------------------------------------------------------

describe("PathShell (Solid) — validateWhen true at mount", () => {
  it("shows the validation summary straight after mounting", async () => {
    const path: PathDefinition = {
      id: "p",
      steps: [
        { id: "step-a", title: "Step A", fieldErrors: () => ({ name: "Required" }) },
        { id: "step-b", title: "Step B" },
      ],
    };
    dispose = render(
      () => (
        <PathShell
          path={path}
          validateWhen={true}
          validationDisplay="summary"
          steps={{ "p:step-a": () => <div>A</div>, "p:step-b": () => <div>B</div> }}
        />
      ),
      container
    );
    await tick();
    expect(container.querySelector(".pw-shell__validation")).not.toBeNull();
    expect(container.textContent).toContain("Required");
  });
});

// validateWhen is a render input (N6): the shell passes it to its step
// components as context.showErrors and reads it for its own summary. It never
// calls validate(), so nothing depends on when the engine starts.
describe("PathShell (Solid) — validateWhen is a render input", () => {
  const formPath: PathDefinition = {
    id: "p",
    steps: [
      { id: "step-a", title: "Step A", fieldErrors: () => ({ name: "Required" }) },
      { id: "step-b", title: "Step B" },
    ],
  };
  function StepA() {
    const { showErrors } = usePathContext();
    return <div data-testid="show">{String(showErrors())}</div>;
  }
  function mountForm(validateWhen: boolean, engine?: PathEngine) {
    const [vw, setVw] = createSignal(validateWhen);
    dispose = render(
      () => (
        <PathShell
          path={formPath}
          engine={engine}
          validateWhen={vw()}
          validationDisplay="summary"
          steps={{ "p:step-a": () => <StepA />, "p:step-b": () => <div>B</div> }}
        />
      ),
      container
    );
    return setVw;
  }
  const show = () => container.querySelector('[data-testid="show"]')?.textContent;

  it("shows errors on an engine started after mount, without touching the engine", async () => {
    const engine = new PathEngine();
    mountForm(true, engine);
    await tick();
    await engine.start(formPath);
    await tick();

    expect(container.textContent).toContain("Required");
    expect(show()).toBe("true");
    expect(engine.snapshot()!.hasValidated).toBe(false);
  });

  it("hides the errors again when validateWhen goes false", async () => {
    const setVw = mountForm(true);
    await tick();
    expect(container.textContent).toContain("Required");

    setVw(false);
    await tick();
    expect(container.textContent).not.toContain("Required");
    expect(show()).toBe("false");
  });

  it("shows errors once the user attempts Next, with validateWhen false", async () => {
    mountForm(false);
    await tick();
    expect(show()).toBe("false");
    (container.querySelector(".pw-shell__btn--next") as HTMLButtonElement).click();
    await tick();
    expect(show()).toBe("true");
    expect(container.textContent).toContain("Required");
  });
});

// ---------------------------------------------------------------------------
// StepChoice content lookup — keyed by the selected inner step id (formId)
// ---------------------------------------------------------------------------

describe("PathShell (Solid) — StepChoice content lookup", () => {
  const choicePath: PathDefinition = {
    id: "choice",
    steps: [
      {
        id: "type",
        select: () => "type-b",
        steps: [{ id: "type-a" }, { id: "type-b" }],
      },
      { id: "done" },
    ],
  };

  it("renders the template registered under the selected inner step id", async () => {
    dispose = render(
      () => (
        <PathShell
          path={choicePath}
          steps={{
            "choice:type-a": () => <div class="by-inner-a">Inner A</div>,
            "choice:type-b": () => <div class="by-inner-b">Inner B</div>,
            "choice:done": () => <div />,
          }}
        />
      ),
      container
    );
    await tick();
    expect(container.querySelector(".by-inner-b")).not.toBeNull();
    expect(container.querySelector(".by-inner-a")).toBeNull();
  });

  it("does not render a template registered under the choice's own id", async () => {
    dispose = render(
      () => (
        <PathShell
          path={choicePath}
          steps={{
            "choice:type": () => <div class="by-choice">Choice content</div>,
            "choice:done": () => <div />,
          }}
        />
      ),
      container
    );
    await tick();
    expect(container.querySelector(".by-choice")).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// Custom header visibility (review finding A7)
// ---------------------------------------------------------------------------

describe("PathShell (Solid) — custom header visibility", () => {
  const header = (s: PathSnapshot) => <div class="custom-header">Step {s.stepIndex + 1}</div>;

  it("renders a custom header for a single-step path (the default header is what hides for one step)", async () => {
    dispose = render(
      () => (
        <PathShell
          path={singleStepPath}
          renderHeader={header}
          steps={{ "single:only": () => <div>Only</div> }}
        />
      ),
      container
    );
    await tick();
    expect(container.querySelector(".custom-header")).not.toBeNull();
  });

  it("hides a custom header when hideProgress is set", async () => {
    dispose = render(
      () => (
        <PathShell
          path={threeStepPath()}
          hideProgress
          renderHeader={header}
          steps={{ "test:step-a": () => <div />, "test:step-b": () => <div />, "test:step-c": () => <div /> }}
        />
      ),
      container
    );
    await tick();
    expect(container.querySelector(".custom-header")).toBeNull();
  });

  it('hides a custom header under layout="tabs"', async () => {
    dispose = render(
      () => (
        <PathShell
          path={threeStepPath()}
          layout="tabs"
          renderHeader={header}
          steps={{ "test:step-a": () => <div />, "test:step-b": () => <div />, "test:step-c": () => <div /> }}
        />
      ),
      container
    );
    await tick();
    expect(container.querySelector(".custom-header")).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// restoreKey — remount restores without re-running hooks or losing state
// ---------------------------------------------------------------------------

describe("PathShell (Solid) — restoreKey remount fidelity", () => {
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
    dispose = render(
      () => (
        <PathShell
          path={outer}
          labels={{ next: "OuterNext", back: "OuterBack" }}
          steps={{
            "outer:host": () => (
              <PathShell
                path={inner}
                restoreKey="inner"
                validationDisplay="summary"
                labels={{ next: "InnerNext", complete: "InnerComplete" }}
                steps={{
                  "inner:inner-a": () => <div>Inner Content A</div>,
                  "inner:inner-b": () => <div>Inner Content B</div>,
                }}
              />
            ),
            "outer:after": () => <div>After</div>,
          }}
        />
      ),
      container
    );
    await tick();
    const click = async (label: string) => {
      const btn = Array.from(container.querySelectorAll("button")).find(
        (b) => b.textContent?.trim() === label
      );
      expect(btn, `button "${label}"`).toBeDefined();
      (btn as HTMLButtonElement).click();
      await tick();
    };
    expect(enterA).toHaveBeenCalledTimes(1);

    await click("InnerNext");
    expect(container.textContent).toContain("Inner Content B");
    await click("InnerComplete");
    expect(container.textContent).toContain("City required");

    await click("OuterNext");
    expect(container.textContent).toContain("After");
    expect(container.textContent).not.toContain("Inner Content B");
    await click("OuterBack");

    expect(container.textContent).toContain("Inner Content B");
    expect(container.textContent).toContain("City required");
    expect(enterA).toHaveBeenCalledTimes(1);
    expect(leaveA).toHaveBeenCalledTimes(1);
    expect(enterB).toHaveBeenCalledTimes(1);
  });

  // The value under restoreKey is { data, serializedState } (N7).
  const twoTabs: PathDefinition = { id: "inner", steps: [{ id: "inner-a" }, { id: "inner-b" }] };
  const outerOne: PathDefinition = { id: "outer", steps: [{ id: "host" }] };
  function InnerA() {
    const { snapshot } = usePathContext();
    return <div>{`Inner Content A ${String(snapshot().data.city)}`}</div>;
  }
  let outerSnapshot: () => PathSnapshot | null = () => null;
  function mountNested(outerData: Record<string, unknown>) {
    function Host() {
      const outerCtx = usePathContext();
      outerSnapshot = outerCtx.snapshot;
      return (
        <PathShell
          path={twoTabs}
          restoreKey="inner"
          initialData={{ city: "Fresh" }}
          labels={{ next: "InnerNext" }}
          steps={{ "inner:inner-a": () => <InnerA />, "inner:inner-b": () => <div>Inner Content B</div> }}
        />
      );
    }
    dispose = render(
      () => (
        <PathShell
          path={outerOne}
          hideFooter
          initialData={outerData}
          steps={{ "outer:host": () => <Host /> }}
        />
      ),
      container
    );
    return () => outerSnapshot()?.data.inner as RestoreKeyValue;
  }

  it("stores only the inner data and its serialized state under restoreKey, which is not an edit of the outer step", async () => {
    const stored = mountNested({});
    await tick();
    const next = Array.from(container.querySelectorAll("button")).find(
      (b) => b.textContent?.trim() === "InnerNext"
    );
    (next as HTMLButtonElement).click();
    await tick();
    expect(container.textContent).toContain("Inner Content B");
    expect(Object.keys(stored()).sort()).toEqual(["data", "serializedState"]);
    expect(stored().data).toEqual({ city: "Fresh" });
    expect(stored().serializedState.currentStepId).toBe("inner-b");
    expect(outerSnapshot()?.isDirty).toBe(false);
  });

  it("starts the inner path fresh from a stored value without serializedState (written before 0.13)", async () => {
    const legacyEngine = new PathEngine();
    await legacyEngine.start(twoTabs, { city: "Old" });
    await legacyEngine.next();
    mountNested({ inner: legacyEngine.snapshot() });
    await tick();
    expect(container.textContent).toContain("Inner Content A Fresh");
    expect(container.textContent).not.toContain("Inner Content B");
  });
});

// ---------------------------------------------------------------------------
// A late engine prop is adopted (review: late `engine` prop ignored)
// ---------------------------------------------------------------------------

describe("PathShell (Solid) — late engine prop", () => {
  it("shows the empty state until the engine arrives, then renders and drives that engine", async () => {
    const { createSignal } = await import("solid-js");
    const { PathEngine } = await import("@daltonr/pathwrite-core");
    const started = new PathEngine();
    await started.start(threeStepPath(), { name: "restored" });
    const [engine, setEngine] = createSignal<InstanceType<typeof PathEngine> | undefined>(undefined);
    dispose = render(
      () => (
        <PathShell
          path={threeStepPath()}
          autoStart={false}
          engine={engine()}
          steps={{
            "test:step-a": () => <div>Content A</div>,
            "test:step-b": () => <div>Content B</div>,
            "test:step-c": () => <div>Content C</div>,
          }}
        />
      ),
      container
    );
    await tick();
    expect(container.textContent).toContain("No active path");

    setEngine(started);
    await tick();
    expect(container.textContent).toContain("Content A");

    (container.querySelector(".pw-shell__btn--next") as HTMLButtonElement).click();
    await tick();
    expect(started.snapshot()?.stepId).toBe("step-b");
    expect(container.textContent).toContain("Content B");
  });
});

// ---------------------------------------------------------------------------
// Busy while a navigation is in flight (workstream 1): the shell reads
// snapshot.pending, because status stays "idle" until the navigation commits.
// ---------------------------------------------------------------------------

describe("PathShell (Solid) — busy while a navigation is in flight", () => {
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

    dispose = render(
      () => (
        <PathShell
          path={held}
          steps={{ "held:a": () => <div>Content a</div>, "held:b": () => <div>Content b</div> }}
        />
      ),
      container
    );
    await tick();
    const next = () => container.querySelector(".pw-shell__btn--next") as HTMLButtonElement;
    expect(next().disabled).toBe(false);

    next().click();
    await tick();
    expect(next().disabled).toBe(true);
    expect(next().classList.contains("pw-shell__btn--loading")).toBe(true);
    expect(container.textContent).toContain("Content a");

    release();
    await tick();
    expect(container.textContent).toContain("Content b");
    expect(next().disabled).toBe(false);
    expect(next().classList.contains("pw-shell__btn--loading")).toBe(false);
  });
});

describe("PathShell (Solid) — a changed services prop", () => {
  it("reaches steps already on screen, and steps shown later", async () => {
    const [services, setServices] = createSignal({ name: "first" });
    const Step = () => {
      const path = usePathContext<PathData, { name: string }>();
      return <p class="svc">{path.services.name}</p>;
    };
    const engine = new PathEngine();
    await engine.start(threeStepPath());
    dispose = render(
      () => (
        <PathShell
          path={threeStepPath()}
          engine={engine}
          services={services()}
          steps={{ "test:step-a": () => <Step />, "test:step-b": () => <Step /> }}
        />
      ),
      container
    );
    await tick();
    const text = () => container.querySelector(".svc")?.textContent;
    expect(text()).toBe("first");

    setServices({ name: "second" });
    await tick();
    expect(text()).toBe("second");

    await engine.next();
    await tick();
    expect(text()).toBe("second");
  });
});

// ---------------------------------------------------------------------------
// restoreKey — a sub-path opened inside the nested shell (B-035)
// ---------------------------------------------------------------------------

describe("PathShell (Solid) — restoreKey with a sub-path", () => {
  const product: PathDefinition = { id: "product", steps: [{ id: "sku" }] };
  const details: PathDefinition = {
    id: "details",
    steps: [{ id: "form", onSubPathComplete: (_id, data) => ({ sku: data.sku }) }],
    subPaths: [product],
  };
  const outer: PathDefinition = { id: "outer", steps: [{ id: "host" }, { id: "after" }] };

  function Details() {
    const { snapshot, startSubPath } = usePathContext();
    return (
      <div>
        {`Details ${String(snapshot().data.name)} ${String(snapshot().data.sku)}`}
        <button onClick={() => void startSubPath(product, { sku: "A1" })}>AddProduct</button>
      </div>
    );
  }
  function Product() {
    const { snapshot } = usePathContext();
    return <div>{`Product ${String(snapshot().data.sku)}`}</div>;
  }
  function After() {
    const { snapshot } = usePathContext();
    return <div>{`After ${JSON.stringify((snapshot().data.details as RestoreKeyValue).data)}`}</div>;
  }

  it("comes back to an unfinished sub-path, and keeps one finished just before leaving", async () => {
    dispose = render(
      () => (
        <PathShell
          path={outer}
          labels={{ next: "OuterNext", back: "OuterBack" }}
          steps={{
            "outer:host": () => (
              <PathShell
                path={details}
                restoreKey="details"
                initialData={{ name: "Ted" }}
                labels={{ next: "InnerNext" }}
                steps={{ "details:form": () => <Details />, "product:sku": () => <Product /> }}
              />
            ),
            "outer:after": () => <After />,
          }}
        />
      ),
      container
    );
    await tick();
    const click = async (label: string) => {
      const button = Array.from(container.querySelectorAll("button")).find(
        (b) => b.textContent?.trim() === label
      );
      expect(button, `button "${label}"`).toBeDefined();
      (button as HTMLButtonElement).click();
      await tick();
    };

    await click("AddProduct");
    expect(container.textContent).toContain("Product A1");

    // Left half-way: the outer path reads the nested form's data, without the product.
    await click("OuterNext");
    expect(container.textContent).toContain('After {"name":"Ted"}');
    await click("OuterBack");
    expect(container.textContent).toContain("Product A1");

    await click("InnerNext");
    expect(container.textContent).toContain("Details Ted A1");
    // Left at once, before anything else changes.
    await click("OuterNext");
    expect(container.textContent).toContain('After {"name":"Ted","sku":"A1"}');
    await click("OuterBack");
    expect(container.textContent).toContain("Details Ted A1");
  });
});

// The docs say that a custom header replaces the entire progress area.
describe("PathShell (Solid) — a custom header is the only progress shown", () => {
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
    const step = () => <div />;
    const steps = { "parent:p1": step, "parent:p2": step, "child:c1": step, "child:c2": step };
    const header = () => <div class="custom-header" />;
    dispose = render(
      () => <PathShell path={parent} engine={engine} steps={steps} renderHeader={header} />,
      container
    );
    await tick();
    return container;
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
