// @vitest-environment jsdom
import { createElement, useState } from "react";
import { describe, expect, it, vi, afterEach } from "vitest";
import { render, screen, act, cleanup } from "@testing-library/react";
import {
  PathDefinition,
  PathEngine,
  PathSnapshot,
  RestoreKeyValue,
  StepChoice,
} from "@daltonr/pathwrite-core";
import { FieldError, PathShell, PathShellActions, useField, usePathContext } from "../src/index";

afterEach(() => cleanup());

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

const defaultSteps = {
  "test:step-a": createElement("div", null, "Content A"),
  "test:step-b": createElement("div", null, "Content B"),
  "test:step-c": createElement("div", null, "Content C"),
};

function renderShell(props: Partial<Parameters<typeof PathShell>[0]> = {}) {
  const defaults = {
    path: threeStepPath(),
    steps: defaultSteps,
  };
  return render(createElement(PathShell, { ...defaults, ...props } as any));
}

// ---------------------------------------------------------------------------
// A start that fails
// ---------------------------------------------------------------------------

describe("PathShell — a start that fails", () => {
  it("shows the error panel when a shouldSkip fails, and Try again recovers", async () => {
    let up = false;
    const path: PathDefinition = {
      id: "test",
      steps: [
        {
          id: "step-a",
          shouldSkip: () => {
            if (!up) throw new Error("server down");
            return true;
          },
        },
        { id: "step-b" },
      ],
    };
    await act(async () => renderShell({ path }));
    expect(screen.getByText(/server down/)).toBeTruthy();

    up = true;
    await act(async () => screen.getByRole("button", { name: "Try again" }).click());
    expect(screen.queryByText(/server down/)).toBeNull();
    expect(screen.getByText("Content B")).toBeTruthy();
  });
});

// ---------------------------------------------------------------------------
// Auto-start + step content
// ---------------------------------------------------------------------------

describe("PathShell — rendering", () => {
  it("auto-starts and renders the first step content", async () => {
    await act(async () => renderShell());
    expect(screen.getByText("Content A")).toBeTruthy();
  });

  it("shows step labels in the progress header", async () => {
    await act(async () => renderShell());
    expect(screen.getByText("Step A")).toBeTruthy();
    expect(screen.getByText("Step B")).toBeTruthy();
    expect(screen.getByText("Step C")).toBeTruthy();
  });

  it("shows Next button on first step", async () => {
    await act(async () => renderShell());
    expect(screen.getByText("Next")).toBeTruthy();
  });

  it("does not show Previous button on first step", async () => {
    await act(async () => renderShell());
    expect(screen.queryByText("Previous")).toBeNull();
  });

  it("shows Cancel button by default", async () => {
    await act(async () => renderShell());
    expect(screen.getByText("Cancel")).toBeTruthy();
  });

  it("hides Cancel button when hideCancel is true", async () => {
    await act(async () => renderShell({ hideCancel: true }));
    expect(screen.queryByText("Cancel")).toBeNull();
  });

  it("hides progress when hideProgress is true", async () => {
    const { container } = await act(async () => renderShell({ hideProgress: true }));
    expect(container.querySelector(".pw-shell__header")).toBeNull();
  });

  it("hides progress automatically for a single-step path", async () => {
    const singleStepPath: PathDefinition = { id: "single", steps: [{ id: "only" }] };
    const { container } = await act(async () =>
      render(
        createElement(PathShell, {
          path: singleStepPath,
          steps: { "single:only": createElement("div", null, "Only step") },
        } as any)
      )
    );
    expect(container.querySelector(".pw-shell__header")).toBeNull();
  });

  it("still shows progress for a multi-step path", async () => {
    const { container } = await act(async () => renderShell());
    expect(container.querySelector(".pw-shell__header")).toBeTruthy();
  });

  it("still shows progress for a single-step sub-path (nestingLevel > 0)", async () => {
    const { PathEngine } = await import("@daltonr/pathwrite-core");
    const subPath: PathDefinition = { id: "sub", steps: [{ id: "sub-only", title: "Sub Step" }] };
    const parentPath: PathDefinition = {
      id: "parent",
      steps: [{ id: "parent-step", title: "Parent Step" }],
    };
    const engine = new PathEngine();
    await engine.start(parentPath, {});
    await engine.startSubPath(subPath, {});

    const { container } = await act(async () =>
      render(
        createElement(PathShell, {
          engine,
          path: subPath,
          steps: { "sub:sub-only": createElement("div", null, "Sub content") },
        } as any)
      )
    );
    expect(container.querySelector(".pw-shell__header")).toBeTruthy();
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

    const { container } = await act(async () =>
      render(
        createElement(PathShell, {
          engine,
          path: subPath,
          steps: {
            "sub:s1": createElement("div", null, "Sub step 1"),
            "sub:s2": createElement("div", null, "Sub step 2"),
          },
        } as any)
      )
    );

    // Root progress bar should be present
    expect(container.querySelector(".pw-shell__root-progress")).toBeTruthy();
    // Sub-path header should also be present
    expect(container.querySelector(".pw-shell__header")).toBeTruthy();
  });

  it("does not render root progress bar at the top level", async () => {
    const { container } = await act(async () => renderShell());
    expect(container.querySelector(".pw-shell__root-progress")).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// Step keys
// ---------------------------------------------------------------------------

describe("PathShell — step keys", () => {
  it("renders a parent step and a sub-path step that share a step id from their own pathId:stepId keys", async () => {
    const subPath: PathDefinition = { id: "sub", steps: [{ id: "details" }] };
    const parentPath: PathDefinition = { id: "parent", steps: [{ id: "details" }, { id: "review" }] };

    function ParentDetails() {
      const { startSubPath } = usePathContext();
      return createElement("button", { onClick: () => startSubPath(subPath) }, "Parent details");
    }
    function SubDetails() {
      const { next } = usePathContext();
      return createElement("button", { onClick: next }, "Sub details");
    }

    await act(async () =>
      render(
        createElement(PathShell, {
          path: parentPath,
          steps: {
            "parent:details": createElement(ParentDetails),
            "parent:review": createElement("div", null, "Parent review"),
            "sub:details": createElement(SubDetails),
          },
        })
      )
    );
    expect(screen.getByText("Parent details")).toBeTruthy();

    await act(async () => screen.getByText("Parent details").click());
    expect(screen.getByText("Sub details")).toBeTruthy();
    expect(screen.queryByText("Parent details")).toBeNull();

    await act(async () => screen.getByText("Sub details").click()); // completes the sub-path
    expect(screen.getByText("Parent details")).toBeTruthy();
    expect(screen.queryByText("Sub details")).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// Navigation
// ---------------------------------------------------------------------------

describe("PathShell — navigation", () => {
  it("advances to the next step when Next is clicked", async () => {
    await act(async () => renderShell());
    await act(async () => screen.getByText("Next").click());
    expect(screen.getByText("Content B")).toBeTruthy();
    expect(screen.queryByText("Content A")).toBeNull();
  });

  it("shows Previous button on the second step", async () => {
    await act(async () => renderShell());
    await act(async () => screen.getByText("Next").click());
    expect(screen.getByText("Previous")).toBeTruthy();
  });

  it("goes back when Previous is clicked", async () => {
    await act(async () => renderShell());
    await act(async () => screen.getByText("Next").click());
    await act(async () => screen.getByText("Previous").click());
    expect(screen.getByText("Content A")).toBeTruthy();
  });

  it("shows Complete on the last step", async () => {
    await act(async () => renderShell());
    await act(async () => screen.getByText("Next").click());
    await act(async () => screen.getByText("Next").click());
    expect(screen.getByText("Complete")).toBeTruthy();
  });

  it("calls onComplete when Complete is clicked", async () => {
    const onComplete = vi.fn();
    await act(async () => renderShell({ onComplete }));
    await act(async () => screen.getByText("Next").click());
    await act(async () => screen.getByText("Next").click());
    await act(async () => screen.getByText("Complete").click());
    expect(onComplete).toHaveBeenCalledTimes(1);
  });

  it("calls onCancel when Cancel is clicked", async () => {
    const onCancel = vi.fn();
    await act(async () => renderShell({ onCancel }));
    await act(async () => screen.getByText("Cancel").click());
    expect(onCancel).toHaveBeenCalledTimes(1);
  });

  it("applies pw-shell__btn--back class to the Previous button", async () => {
    const { container } = await act(async () => renderShell());
    await act(async () => screen.getByText("Next").click());
    const backBtn = container.querySelector(".pw-shell__btn--back");
    expect(backBtn).toBeTruthy();
    expect(backBtn?.textContent).toBe("Previous");
  });
});

// ---------------------------------------------------------------------------
// restart via renderFooter actions
// ---------------------------------------------------------------------------

describe("PathShell — restart via actions", () => {
  it("actions.restart() resets to step 1 from mid-flow", async () => {
    await act(async () =>
      renderShell({
        renderFooter: (_snap, actions) =>
          createElement(
            "div",
            null,
            createElement("button", { onClick: actions.next }, "Next"),
            createElement("button", { onClick: actions.restart }, "Restart")
          ),
      })
    );
    // Advance to step 2
    await act(async () => screen.getByText("Next").click());
    expect(screen.getByText("Content B")).toBeTruthy();

    // Restart via actions
    await act(async () => screen.getByText("Restart").click());
    expect(screen.getByText("Content A")).toBeTruthy();
  });

  it("actions.restart() from the last step returns to step 1 without completing", async () => {
    await act(async () =>
      renderShell({
        renderFooter: (_snap, actions) =>
          createElement(
            "div",
            null,
            createElement("button", { onClick: actions.next }, "Next"),
            createElement("button", { onClick: actions.restart }, "Restart")
          ),
      })
    );
    // Advance to last step
    await act(async () => screen.getByText("Next").click());
    await act(async () => screen.getByText("Next").click());
    expect(screen.getByText("Content C")).toBeTruthy();

    // Restart before finishing
    await act(async () => screen.getByText("Restart").click());
    expect(screen.getByText("Content A")).toBeTruthy();
  });
});

// ---------------------------------------------------------------------------
// Custom labels
// ---------------------------------------------------------------------------

describe("PathShell — custom labels", () => {
  it("uses custom button labels", async () => {
    await act(async () =>
      renderShell({
        labels: { back: "Prev", next: "Forward", cancel: "Abort" },
      })
    );
    expect(screen.getByText("Forward")).toBeTruthy();
    expect(screen.getByText("Abort")).toBeTruthy();
  });

  it("uses custom complete label on last step", async () => {
    await act(async () => renderShell({ labels: { complete: "Done" } }));
    await act(async () => screen.getByText("Next").click());
    await act(async () => screen.getByText("Next").click());
    expect(screen.getByText("Done")).toBeTruthy();
  });
});

// ---------------------------------------------------------------------------
// Progress indicator
// ---------------------------------------------------------------------------

describe("PathShell — progress", () => {
  it("marks the first step as current and others as upcoming", async () => {
    const { container } = await act(async () => renderShell());
    const steps = container.querySelectorAll(".pw-shell__step");
    expect(steps.length).toBe(3);
    expect(steps[0].classList.contains("pw-shell__step--current")).toBe(true);
    expect(steps[1].classList.contains("pw-shell__step--upcoming")).toBe(true);
    expect(steps[2].classList.contains("pw-shell__step--upcoming")).toBe(true);
  });

  it("marks completed steps after navigation", async () => {
    const { container } = await act(async () => renderShell());
    await act(async () => screen.getByText("Next").click());
    const steps = container.querySelectorAll(".pw-shell__step");
    expect(steps[0].classList.contains("pw-shell__step--completed")).toBe(true);
    expect(steps[1].classList.contains("pw-shell__step--current")).toBe(true);
  });

  it("shows a checkmark on completed steps", async () => {
    const { container } = await act(async () => renderShell());
    await act(async () => screen.getByText("Next").click());
    const dots = container.querySelectorAll(".pw-shell__step-dot");
    expect(dots[0].textContent).toBe("✓");
    expect(dots[1].textContent).toBe("2");
  });
});

// ---------------------------------------------------------------------------
// Render props (custom header/footer)
// ---------------------------------------------------------------------------

describe("PathShell — render props", () => {
  it("uses renderHeader to replace the default header", async () => {
    const renderHeader = (snap: PathSnapshot) =>
      createElement("div", { "data-testid": "custom-header" }, `Step ${snap.stepIndex + 1}`);
    const { container } = await act(async () => renderShell({ renderHeader }));
    expect(screen.getByTestId("custom-header")).toBeTruthy();
    expect(screen.getByTestId("custom-header").textContent).toBe("Step 1");
    expect(container.querySelector(".pw-shell__steps")).toBeNull();
  });

  it("uses renderFooter to replace the default footer", async () => {
    const renderFooter = (_snap: PathSnapshot, actions: PathShellActions) =>
      createElement(
        "div",
        { "data-testid": "custom-footer" },
        createElement("button", { onClick: actions.next }, "Go!")
      );
    await act(async () => renderShell({ renderFooter }));
    expect(screen.getByTestId("custom-footer")).toBeTruthy();
    await act(async () => screen.getByText("Go!").click());
    expect(screen.getByText("Content B")).toBeTruthy();
  });
});

// ---------------------------------------------------------------------------
// autoStart = false
// ---------------------------------------------------------------------------

describe("PathShell — autoStart false", () => {
  it("shows empty state with Start button when autoStart is false", async () => {
    await act(async () => renderShell({ autoStart: false }));
    expect(screen.getByText("No active path.")).toBeTruthy();
    expect(screen.getByText("Start")).toBeTruthy();
  });

  it("starts the path when Start button is clicked", async () => {
    await act(async () => renderShell({ autoStart: false }));
    await act(async () => screen.getByText("Start").click());
    expect(screen.getByText("Content A")).toBeTruthy();
  });
});

// ---------------------------------------------------------------------------
// Context sharing — usePathContext inside PathShell
// ---------------------------------------------------------------------------

describe("PathShell — context sharing", () => {
  it("usePathContext returns snapshot inside a PathShell step component", async () => {
    function StepChild() {
      const { snapshot } = usePathContext();
      return createElement("span", { "data-testid": "ctx-step" }, snapshot?.stepId ?? "none");
    }

    await act(async () =>
      render(
        createElement(PathShell, {
          path: threeStepPath(),
          steps: {
            "test:step-a": createElement(StepChild),
            "test:step-b": createElement("div", null, "B"),
            "test:step-c": createElement("div", null, "C"),
          },
        })
      )
    );
    expect(screen.getByTestId("ctx-step").textContent).toBe("step-a");
  });

  it("usePathContext actions drive navigation from inside a step component", async () => {
    function StepChild() {
      const { next } = usePathContext();
      return createElement("button", { "data-testid": "inner-next", onClick: next }, "Inner Next");
    }

    await act(async () =>
      render(
        createElement(PathShell, {
          path: threeStepPath(),
          steps: {
            "test:step-a": createElement(StepChild),
            "test:step-b": createElement("div", null, "Content B"),
            "test:step-c": createElement("div", null, "C"),
          },
        })
      )
    );
    await act(async () => screen.getByTestId("inner-next").click());
    expect(screen.getByText("Content B")).toBeTruthy();
  });
});

// ---------------------------------------------------------------------------
// fieldErrors
// ---------------------------------------------------------------------------

describe("PathShell — fieldErrors", () => {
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
    await act(async () =>
      render(
        createElement(PathShell, {
          path,
          steps: { "p:step-a": createElement("div", null, "A"), "p:step-b": createElement("div", null, "B") },
        })
      )
    );
    // Errors must be hidden on initial render — "punish late, reward early"
    expect(document.querySelector(".pw-shell__validation")).toBeNull();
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
    await act(async () =>
      render(
        createElement(PathShell, {
          path,
          validationDisplay: "summary",
          steps: { "p:step-a": createElement("div", null, "A"), "p:step-b": createElement("div", null, "B") },
        })
      )
    );
    // Next button is always enabled — clicking it sets hasAttemptedNext; navigation is blocked
    await act(async () => screen.getByText("Next").click());
    expect(screen.getByText("Name")).toBeTruthy();
    expect(screen.getByText("Required")).toBeTruthy();
    expect(screen.getByText("Email")).toBeTruthy();
    expect(screen.getByText("Invalid email address")).toBeTruthy();
  });

  it("clears messages in real-time as data becomes valid after an attempt", async () => {
    const path: PathDefinition = {
      id: "p",
      steps: [
        {
          id: "step-a",
          title: "Step A",
          fieldErrors: (ctx) => ({
            name: (ctx.data as { name: string }).name ? undefined : "Required",
          }),
        },
      ],
    };
    let setDataFn: ((key: string, value: unknown) => void) | undefined;
    function StepA() {
      const ctx = usePathContext();
      setDataFn = ctx.setData as (key: string, value: unknown) => void;
      return createElement("div", null, "A");
    }
    await act(async () =>
      render(
        createElement(PathShell, {
          path,
          validationDisplay: "summary",
          steps: { "p:step-a": createElement(StepA) },
        })
      )
    );
    await act(async () => screen.getByText("Complete").click()); // trigger attempt (single-step uses "Complete")
    expect(screen.getByText("Required")).toBeTruthy();

    await act(async () => setDataFn!("name", "Alice")); // fix the field
    expect(document.querySelector(".pw-shell__validation")).toBeNull();
  });

  it("does not render the validation list when fieldErrors is empty", async () => {
    const path: PathDefinition = {
      id: "p",
      steps: [{ id: "step-a", title: "Step A", fieldErrors: () => ({}) }],
    };
    await act(async () =>
      render(
        createElement(PathShell, {
          path,
          steps: { "p:step-a": createElement("div", null, "A") },
        })
      )
    );
    await act(async () => screen.getByText("Complete").click()); // attempt with no messages (single-step uses "Complete")
    expect(document.querySelector(".pw-shell__validation")).toBeNull();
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
    await act(async () =>
      render(
        createElement(PathShell, {
          path,
          steps: { "p:step-a": createElement("div", null, "A"), "p:step-b": createElement("div", null, "B") },
        })
      )
    );
    // Navigate to step B (canMoveNext: () => true lets navigation succeed)
    await act(async () => screen.getByText("Next").click());
    expect(screen.getByText("B")).toBeTruthy(); // now on step B
    // step-b has fieldErrors but hasAttemptedNext is false — errors not shown yet
    expect(document.querySelector(".pw-shell__validation")).toBeNull();
  });

  it("does not render label span for the _ key", async () => {
    const path: PathDefinition = {
      id: "p",
      steps: [{ id: "step-a", title: "Step A", fieldErrors: () => ({ _: "Form-level error" }) }],
    };
    await act(async () =>
      render(
        createElement(PathShell, {
          path,
          validationDisplay: "summary",
          steps: { "p:step-a": createElement("div", null, "A") },
        })
      )
    );
    // Trigger hasAttemptedNext — navigation blocked (canMoveNext=false from fieldErrors)
    await act(async () => screen.getByText("Complete").click()); // single-step uses "Complete"
    expect(document.querySelector(".pw-shell__validation-label")).toBeNull();
    expect(screen.getByText("Form-level error")).toBeTruthy();
  });
});

// ---------------------------------------------------------------------------
// layout
// ---------------------------------------------------------------------------

describe("PathShell — layout", () => {
  it("auto mode uses wizard layout for multi-step paths", async () => {
    await act(async () => renderShell({ path: threeStepPath() }));
    // Next button on right, Back button hidden on first step
    const footer = document.querySelector(".pw-shell__footer")!;
    const leftButtons = footer.querySelector(".pw-shell__footer-left")!.querySelectorAll("button");
    const rightButtons = footer.querySelector(".pw-shell__footer-right")!.querySelectorAll("button");
    expect(leftButtons.length).toBe(0); // no back on first step
    expect(rightButtons.length).toBe(2); // Cancel + Next
  });

  it("auto mode uses form layout for single-step top-level paths", async () => {
    const singleStepPath: PathDefinition = {
      id: "form",
      steps: [{ id: "contact", title: "Contact Form" }],
    };
    await act(async () =>
      render(
        createElement(PathShell, {
          path: singleStepPath,
          steps: { "form:contact": createElement("div", null, "Form Content") },
        })
      )
    );
    const footer = document.querySelector(".pw-shell__footer")!;
    const leftButtons = footer.querySelector(".pw-shell__footer-left")!.querySelectorAll("button");
    const rightButtons = footer.querySelector(".pw-shell__footer-right")!.querySelectorAll("button");
    expect(leftButtons.length).toBe(1); // Cancel on left in form mode
    expect(rightButtons.length).toBe(1); // Only Next on right
    expect(leftButtons[0].textContent).toBe("Cancel");
    expect(rightButtons[0].textContent).toBe("Complete");
  });

  it("explicit wizard mode overrides auto-detection", async () => {
    const singleStepPath: PathDefinition = {
      id: "form",
      steps: [{ id: "contact", title: "Contact Form" }],
    };
    await act(async () =>
      render(
        createElement(PathShell, {
          path: singleStepPath,
          steps: { "form:contact": createElement("div", null, "Form Content") },
          layout: "wizard",
        })
      )
    );
    const footer = document.querySelector(".pw-shell__footer")!;
    const leftButtons = footer.querySelector(".pw-shell__footer-left")!.querySelectorAll("button");
    const rightButtons = footer.querySelector(".pw-shell__footer-right")!.querySelectorAll("button");
    expect(leftButtons.length).toBe(0); // No back on first step in wizard mode
    expect(rightButtons.length).toBe(2); // Cancel + Next on right
  });

  it("renders a StepChoice's selected inner step from its pathId:formId key, not the choice id", async () => {
    const path: PathDefinition = {
      id: "test",
      steps: [
        {
          id: "type-choice",
          select: () => "type-b",
          steps: [{ id: "type-a" }, { id: "type-b" }],
        } satisfies StepChoice,
      ],
    };
    await act(async () =>
      render(
        createElement(PathShell, {
          path,
          steps: {
            "test:type-choice": createElement("div", null, "Choice"),
            "test:type-a": createElement("div", null, "Form A"),
            "test:type-b": createElement("div", null, "Form B"),
          },
        } as any)
      )
    );
    expect(screen.getByText("Form B")).toBeTruthy();
    expect(screen.queryByText("Form A")).toBeNull();
    expect(screen.queryByText("Choice")).toBeNull();
  });

  it("explicit form mode overrides auto-detection", async () => {
    await act(async () => renderShell({ path: threeStepPath(), layout: "form" }));
    const footer = document.querySelector(".pw-shell__footer")!;
    const leftButtons = footer.querySelector(".pw-shell__footer-left")!.querySelectorAll("button");
    const rightButtons = footer.querySelector(".pw-shell__footer-right")!.querySelectorAll("button");
    expect(leftButtons.length).toBe(1); // Cancel on left in form mode
    expect(rightButtons.length).toBe(1); // Only Next on right
    expect(leftButtons[0].textContent).toBe("Cancel");
  });

  it("layout=tabs hides both the progress header and footer", async () => {
    await act(async () => renderShell({ path: threeStepPath(), layout: "tabs" }));
    expect(document.querySelector(".pw-shell__header")).toBeNull();
    expect(document.querySelector(".pw-shell__footer")).toBeNull();
  });
});

describe("PathShell — validateWhen", () => {
  it("does not show validation errors when validateWhen is false", async () => {
    const path: PathDefinition = {
      id: "p",
      steps: [
        { id: "step-a", title: "Step A", fieldErrors: () => ({ name: "Required" }) },
        { id: "step-b", title: "Step B" },
      ],
    };
    await act(async () =>
      render(
        createElement(PathShell, {
          path,
          validateWhen: false,
          validationDisplay: "summary",
          steps: { "p:step-a": createElement("div", null, "A"), "p:step-b": createElement("div", null, "B") },
        })
      )
    );
    expect(document.querySelector(".pw-shell__validation")).toBeNull();
  });

  it("shows validation errors on all steps when validateWhen becomes true", async () => {
    const path: PathDefinition = {
      id: "p",
      steps: [
        { id: "step-a", title: "Step A", fieldErrors: () => ({ name: "Required" }) },
        { id: "step-b", title: "Step B" },
      ],
    };
    const { rerender } = await act(async () =>
      render(
        createElement(PathShell, {
          path,
          validateWhen: false,
          validationDisplay: "summary",
          steps: { "p:step-a": createElement("div", null, "A"), "p:step-b": createElement("div", null, "B") },
        })
      )
    );
    expect(document.querySelector(".pw-shell__validation")).toBeNull();
    await act(async () =>
      rerender(
        createElement(PathShell, {
          path,
          validateWhen: true,
          validationDisplay: "summary",
          steps: { "p:step-a": createElement("div", null, "A"), "p:step-b": createElement("div", null, "B") },
        })
      )
    );
    expect(screen.getByText("Required")).toBeTruthy();
  });
});

// validateWhen is a render input (N6): the shell passes it to its step
// components as context.showErrors and reads it for its own summary. It never
// calls validate(), so nothing depends on when the engine starts.
describe("PathShell — validateWhen is a render input", () => {
  const formPath: PathDefinition = {
    id: "p",
    steps: [
      { id: "step-a", title: "Step A", fieldErrors: () => ({ name: "Required" }) },
      { id: "step-b", title: "Step B" },
    ],
  };
  function StepA() {
    const { showErrors } = usePathContext();
    return createElement("div", { "data-testid": "show" }, String(showErrors));
  }
  const shell = (props: Record<string, unknown>) =>
    createElement(PathShell, {
      path: formPath,
      validationDisplay: "summary",
      steps: { "p:step-a": createElement(StepA), "p:step-b": createElement("div", null, "B") },
      ...props,
    } as never);

  it("shows errors on an engine started after mount, without touching the engine", async () => {
    const engine = new PathEngine();
    await act(async () => render(shell({ engine, validateWhen: true })));
    await act(() => engine.start(formPath));

    expect(screen.getByText("Required")).toBeTruthy();
    expect(screen.getByTestId("show").textContent).toBe("true");
    expect(engine.snapshot()!.hasValidated).toBe(false);
  });

  it("hides the errors again when validateWhen goes false", async () => {
    const { rerender } = await act(async () => render(shell({ validateWhen: true })));
    expect(screen.getByText("Required")).toBeTruthy();

    await act(async () => rerender(shell({ validateWhen: false })));
    expect(screen.queryByText("Required")).toBeNull();
    expect(screen.getByTestId("show").textContent).toBe("false");
  });

  it("shows errors once the user attempts Next, with validateWhen false", async () => {
    await act(async () => render(shell({ validateWhen: false })));
    expect(screen.getByTestId("show").textContent).toBe("false");
    await act(async () => screen.getByText("Next").click());
    expect(screen.getByTestId("show").textContent).toBe("true");
    expect(screen.getByText("Required")).toBeTruthy();
  });

  it("useField and FieldError show the error under validateWhen", async () => {
    function Field() {
      const name = useField<{ name: string }, "name">("name");
      return createElement(
        "div",
        null,
        createElement("span", { "data-testid": "use-field" }, name.error ?? "none"),
        createElement(FieldError, { field: "name" })
      );
    }
    await act(async () =>
      render(
        shell({
          validateWhen: true,
          validationDisplay: "inline",
          steps: { "p:step-a": createElement(Field), "p:step-b": createElement("div", null, "B") },
        })
      )
    );
    expect(screen.getByTestId("use-field").textContent).toBe("Required");
    expect(document.querySelector(".pw-field-error")?.textContent).toBe("Required");
  });
});

// ---------------------------------------------------------------------------
// restoreKey — nested shell state sync and restoration
// ---------------------------------------------------------------------------

describe("PathShell — restoreKey", () => {
  function innerTwoStepPath(): PathDefinition {
    return {
      id: "inner",
      steps: [
        { id: "inner-a", title: "Tab A" },
        { id: "inner-b", title: "Tab B" },
      ],
    };
  }

  function outerSingleStepPath(): PathDefinition {
    return {
      id: "outer",
      steps: [{ id: "outer-step", title: "Outer Step" }],
    };
  }

  // The value under restoreKey is { data, serializedState } (N7): the inner
  // data, for the outer path to read, and the engine state to restore from.
  it("stores only the inner data and its serialized state under restoreKey, which is not an edit of the outer step", async () => {
    let capturedOuterCtx: ReturnType<typeof usePathContext> | undefined;

    function OuterStep() {
      capturedOuterCtx = usePathContext();
      return createElement(PathShell, {
        path: innerTwoStepPath(),
        restoreKey: "inner",
        initialData: { city: "Cork" },
        steps: {
          "inner:inner-a": createElement("div", null, "Inner Content A"),
          "inner:inner-b": createElement("div", null, "Inner Content B"),
        },
      } as never);
    }

    await act(async () =>
      render(
        createElement(PathShell, {
          path: outerSingleStepPath(),
          hideFooter: true,
          steps: { "outer:outer-step": createElement(OuterStep) },
        } as never)
      )
    );
    await act(async () => screen.getByText("Next").click());

    expect(screen.getByText("Inner Content B")).toBeTruthy();
    const stored = capturedOuterCtx?.snapshot?.data.inner as RestoreKeyValue;
    expect(Object.keys(stored).sort()).toEqual(["data", "serializedState"]);
    expect(stored.data).toEqual({ city: "Cork" });
    expect(stored.serializedState.currentStepId).toBe("inner-b");
    expect(capturedOuterCtx?.snapshot?.isDirty).toBe(false);
  });

  it("restores inner shell to the stored step on mount when restoreKey data is present", async () => {
    const innerEngine = new PathEngine();
    await innerEngine.start(innerTwoStepPath(), {});
    await innerEngine.next();
    const stored = { data: {}, serializedState: innerEngine.exportState() };

    function OuterStep() {
      return createElement(PathShell, {
        path: innerTwoStepPath(),
        restoreKey: "inner",
        steps: {
          "inner:inner-a": createElement("div", null, "Inner Content A"),
          "inner:inner-b": createElement("div", null, "Inner Content B"),
        },
      } as never);
    }

    await act(async () =>
      render(
        createElement(PathShell, {
          path: outerSingleStepPath(),
          hideFooter: true,
          initialData: { inner: stored },
          steps: { "outer:outer-step": createElement(OuterStep) },
        } as never)
      )
    );

    // Inner shell should have restored to inner-b, not started at inner-a
    expect(screen.getByText("Inner Content B")).toBeTruthy();
    expect(screen.queryByText("Inner Content A")).toBeNull();
  });

  it("starts the inner path fresh from a stored value without serializedState (written before 0.13)", async () => {
    // What 0.12 stored: the inner snapshot alone, here on inner-b.
    const innerEngine = new PathEngine();
    await innerEngine.start(innerTwoStepPath(), { city: "Old" });
    await innerEngine.next();
    const legacy = innerEngine.snapshot();

    function InnerA() {
      const { snapshot } = usePathContext();
      return createElement("div", null, `Inner Content A ${String(snapshot.data.city)}`);
    }
    function OuterStep() {
      return createElement(PathShell, {
        path: innerTwoStepPath(),
        restoreKey: "inner",
        initialData: { city: "Fresh" },
        steps: {
          "inner:inner-a": createElement(InnerA),
          "inner:inner-b": createElement("div", null, "Inner Content B"),
        },
      } as never);
    }

    await act(async () =>
      render(
        createElement(PathShell, {
          path: outerSingleStepPath(),
          hideFooter: true,
          initialData: { inner: legacy },
          steps: { "outer:outer-step": createElement(OuterStep) },
        } as never)
      )
    );

    expect(screen.getByText("Inner Content A Fresh")).toBeTruthy();
    expect(screen.queryByText("Inner Content B")).toBeNull();
  });

  it("restoreKey is a no-op when there is no outer PathShell ancestor", async () => {
    // Top-level shell with restoreKey — should start normally at step 0
    await act(async () =>
      render(
        createElement(PathShell, {
          path: innerTwoStepPath(),
          restoreKey: "orphan",
          steps: {
            "inner:inner-a": createElement("div", null, "Inner Content A"),
            "inner:inner-b": createElement("div", null, "Inner Content B"),
          },
        } as any)
      )
    );

    expect(screen.getByText("Inner Content A")).toBeTruthy();
    expect(screen.queryByText("Inner Content B")).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// validateWhen already true at mount (review finding A3)
// ---------------------------------------------------------------------------

describe("PathShell — validateWhen true at mount", () => {
  it("shows the validation summary straight after mounting", async () => {
    const path: PathDefinition = {
      id: "p",
      steps: [
        { id: "step-a", title: "Step A", fieldErrors: () => ({ name: "Required" }) },
        { id: "step-b", title: "Step B" },
      ],
    };
    await act(async () =>
      render(
        createElement(PathShell, {
          path,
          validateWhen: true,
          validationDisplay: "summary",
          steps: { "p:step-a": createElement("div", null, "A"), "p:step-b": createElement("div", null, "B") },
        })
      )
    );
    expect(document.querySelector(".pw-shell__validation")).not.toBeNull();
    expect(screen.getByText("Required")).toBeTruthy();
  });
});

// ---------------------------------------------------------------------------
// restoreKey — remount restores without re-running hooks or losing state
// ---------------------------------------------------------------------------

describe("PathShell — restoreKey remount fidelity", () => {
  it("a remounted inner shell resumes where it was: no hooks re-fire, attempted state survives", async () => {
    const leaveA = vi.fn();
    const enterA = vi.fn();
    const enterB = vi.fn();
    const inner: PathDefinition = {
      id: "inner",
      steps: [
        { id: "inner-a", title: "Tab A", onLeave: leaveA, onEnter: enterA },
        {
          id: "inner-b",
          title: "Tab B",
          onEnter: enterB,
          fieldErrors: ({ data }) => (data.city ? {} : { city: "City required" }),
        },
      ],
    };
    const outer: PathDefinition = { id: "outer", steps: [{ id: "host" }, { id: "after" }] };

    function Host() {
      return createElement(PathShell, {
        path: inner,
        restoreKey: "inner",
        validationDisplay: "summary",
        steps: {
          "inner:inner-a": createElement("div", null, "Inner Content A"),
          "inner:inner-b": createElement("div", null, "Inner Content B"),
        },
      } as any);
    }

    await act(async () =>
      render(
        createElement(PathShell, {
          path: outer,
          labels: { next: "Outer Next", back: "Outer Back" },
          steps: { "outer:host": createElement(Host), "outer:after": createElement("div", null, "After") },
        } as any)
      )
    );
    expect(enterA).toHaveBeenCalledTimes(1);

    // inner-a → inner-b, then an attempt on inner-b that the field error blocks
    await act(async () => screen.getByText("Next").click());
    expect(screen.getByText("Inner Content B")).toBeTruthy();
    await act(async () => screen.getByText("Complete").click()); // last inner step: the button reads "Complete"
    expect(screen.getByText("City required")).toBeTruthy();
    expect(leaveA).toHaveBeenCalledTimes(1);
    expect(enterB).toHaveBeenCalledTimes(1);

    // Leave the host step (inner shell unmounts) and come back (it remounts)
    await act(async () => screen.getByText("Outer Next").click());
    expect(screen.getByText("After")).toBeTruthy();
    expect(screen.queryByText("Inner Content B")).toBeNull();
    await act(async () => screen.getByText("Outer Back").click());

    // Resumed on inner-b with the blocked attempt still visible…
    expect(screen.getByText("Inner Content B")).toBeTruthy();
    expect(screen.getByText("City required")).toBeTruthy();
    // …and without replaying the path from inner-a to get there.
    expect(enterA).toHaveBeenCalledTimes(1);
    expect(leaveA).toHaveBeenCalledTimes(1);
    expect(enterB).toHaveBeenCalledTimes(1);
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

    const { container } = await act(async () =>
      renderShell({
        path: held,
        steps: {
          "held:a": createElement("div", null, "Content a"),
          "held:b": createElement("div", null, "Content b"),
        },
      })
    );
    const next = () => container.querySelector(".pw-shell__btn--next") as HTMLButtonElement;
    expect(next().disabled).toBe(false);

    await act(async () => next().click());
    expect(next().disabled).toBe(true);
    expect(next().classList.contains("pw-shell__btn--loading")).toBe(true);
    expect(screen.getByText("Content a")).toBeTruthy();

    await act(async () => release());
    expect(screen.getByText("Content b")).toBeTruthy();
    expect(next().disabled).toBe(false);
    expect(next().classList.contains("pw-shell__btn--loading")).toBe(false);
  });
});

describe("PathShell — two FieldErrors for one field", () => {
  it("keeps the field out of the summary until the last one is removed", async () => {
    const path: PathDefinition = {
      id: "p",
      steps: [{ id: "a", fieldErrors: () => ({ name: "Required" }) }],
    };
    let setCount!: (n: number) => void;
    function Step() {
      const [count, set] = useState(2);
      setCount = set;
      return createElement(
        "div",
        null,
        Array.from({ length: count }, (_, i) => createElement(FieldError, { key: i, field: "name" }))
      );
    }
    const { container } = render(
      createElement(PathShell, { path, validateWhen: true, steps: { "p:a": createElement(Step) } })
    );
    await act(async () => {});
    const inline = () => container.querySelectorAll(".pw-field-error").length;
    const summary = () => container.querySelector(".pw-shell__validation");
    expect([inline(), summary()]).toEqual([2, null]);

    act(() => setCount(1));
    expect([inline(), summary()]).toEqual([1, null]);

    act(() => setCount(0));
    expect(inline()).toBe(0);
    expect(summary()?.textContent).toContain("Required");
  });
});

// ---------------------------------------------------------------------------
// restoreKey — a sub-path opened inside the nested shell (B-035)
// ---------------------------------------------------------------------------

describe("PathShell (React) — restoreKey with a sub-path", () => {
  const product: PathDefinition = { id: "product", steps: [{ id: "sku" }] };
  const details: PathDefinition = {
    id: "details",
    steps: [{ id: "form", onSubPathComplete: (_id, data) => ({ sku: data.sku }) }],
    subPaths: [product],
  };
  const outer: PathDefinition = { id: "outer", steps: [{ id: "host" }, { id: "after" }] };

  function Details() {
    const { snapshot, startSubPath } = usePathContext();
    return createElement(
      "div",
      null,
      `Details ${String(snapshot.data.name)} ${String(snapshot.data.sku)}`,
      createElement("button", { onClick: () => void startSubPath(product, { sku: "A1" }) }, "AddProduct")
    );
  }
  function Product() {
    return createElement("div", null, `Product ${String(usePathContext().snapshot.data.sku)}`);
  }
  function After() {
    const { details: stored } = usePathContext().snapshot.data;
    return createElement("div", null, `After ${JSON.stringify((stored as RestoreKeyValue).data)}`);
  }
  function Host() {
    return createElement(PathShell, {
      path: details,
      restoreKey: "details",
      initialData: { name: "Ted" },
      labels: { next: "InnerNext" },
      steps: { "details:form": createElement(Details), "product:sku": createElement(Product) },
    } as never);
  }

  it("comes back to an unfinished sub-path, and keeps one finished just before leaving", async () => {
    const { container } = await act(async () =>
      render(
        createElement(PathShell, {
          path: outer,
          labels: { next: "OuterNext", back: "OuterBack" },
          steps: { "outer:host": createElement(Host), "outer:after": createElement(After) },
        } as never)
      )
    );
    const click = (label: string) =>
      act(async () => {
        const button = Array.from(container.querySelectorAll("button")).find((b) =>
          b.textContent?.includes(label)
        );
        expect(button, `button "${label}"`).toBeDefined();
        button!.click();
      });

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
describe("PathShell (React) — a custom header is the only progress shown", () => {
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
    const renderHeader = () => createElement("div", { className: "custom-header" });
    const step = createElement("div");
    const steps = { "parent:p1": step, "parent:p2": step, "child:c1": step, "child:c2": step };
    const props = { engine, path: parent, steps, renderHeader };
    return (await act(async () => render(createElement(PathShell, props)))).container;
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
