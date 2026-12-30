// @vitest-environment jsdom
//
// PathShell (React Native) rendered through the react-native stub in
// __mocks__/react-native.ts: primitives become plain DOM elements, so these
// tests assert on the same behaviour the web shells are tested for.

import { createElement } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { render, screen, act, cleanup } from "@testing-library/react";
import { PathEngine } from "@daltonr/pathwrite-core";
import type { PathDefinition, RestoreKeyValue } from "@daltonr/pathwrite-core";
import { PathShell, usePathContext } from "../src/index";

afterEach(() => cleanup());

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function renderShell(path: PathDefinition, props: Record<string, unknown> = {}) {
  const steps = Object.fromEntries(
    path.steps.map((s) => [`${path.id}:${s.id}`, createElement("span", null, `Content ${s.id}`)])
  );
  return act(async () => render(createElement(PathShell, { path, steps, ...props } as any)));
}

function nextButton(): HTMLButtonElement {
  const label = screen.getByText(/Next →|Complete/);
  return label.closest("button") as HTMLButtonElement;
}

// ---------------------------------------------------------------------------
// Next stays pressable when the guard would block (review finding A2)
// ---------------------------------------------------------------------------

describe("PathShell (React Native) — Next is pressable when the step is invalid", () => {
  const fieldErrorsPath: PathDefinition = {
    id: "p",
    steps: [
      { id: "details", title: "Details", fieldErrors: ({ data }) => (data.name ? {} : { name: "Required" }) },
      { id: "done", title: "Done" },
    ],
  };

  it("does not disable Next because canMoveNext is false", async () => {
    await renderShell(fieldErrorsPath);
    const btn = nextButton();
    expect(btn).not.toBeNull();
    expect(btn.disabled).toBe(false);
  });

  it("pressing Next on an invalid step reveals the validation summary", async () => {
    await renderShell(fieldErrorsPath, { validationDisplay: "summary" });
    expect(screen.queryByText("Required")).toBeNull(); // punished late: nothing until an attempt

    await act(async () => {
      nextButton().click();
    });

    expect(screen.getByText("Required")).not.toBeNull();
    expect(screen.getByText("Content details")).not.toBeNull(); // still on the step
  });

  it("pressing Next on a step blocked by canMoveNext shows the blocking reason", async () => {
    const guarded: PathDefinition = {
      id: "g",
      steps: [
        {
          id: "terms",
          title: "Terms",
          canMoveNext: ({ data }) =>
            data.accepted ? true : { allowed: false, reason: "Accept the terms first" },
        },
        { id: "done", title: "Done" },
      ],
    };
    await renderShell(guarded);
    expect(screen.queryByText("Accept the terms first")).toBeNull();
    expect(nextButton().disabled).toBe(false);

    await act(async () => {
      nextButton().click();
    });

    expect(screen.getByText("Accept the terms first")).not.toBeNull();
    expect(screen.getByText("Content terms")).not.toBeNull();
  });

  it("still disables Next while a navigation is in flight", async () => {
    let release!: () => void;
    const slow: PathDefinition = {
      id: "s",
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
    await renderShell(slow);
    expect(nextButton().disabled).toBe(false);

    await act(async () => {
      nextButton().click();
    });
    // The "Next →" label is replaced by the spinner while busy; find the button by its footer position.
    const busy = document.querySelector("button[disabled]") as HTMLButtonElement | null;
    expect(busy).not.toBeNull();

    await act(async () => {
      release();
    });
    expect(nextButton().disabled).toBe(false);
    expect(screen.getByText("Content b")).not.toBeNull();
  });
});

// ---------------------------------------------------------------------------
// validateWhen already true at mount (review finding A3)
// ---------------------------------------------------------------------------

describe("PathShell (React Native) — validateWhen true at mount", () => {
  it("shows the validation summary straight after mounting", async () => {
    const path: PathDefinition = {
      id: "p",
      steps: [
        { id: "step-a", title: "Step A", fieldErrors: () => ({ name: "Required" }) },
        { id: "step-b", title: "Step B" },
      ],
    };
    await renderShell(path, { validateWhen: true, validationDisplay: "summary" });
    expect(screen.getByText("Required")).not.toBeNull();
  });
});

// validateWhen is a render input (N6): the shell passes it to its step
// components as context.showErrors and reads it for its own summary. It never
// calls validate(), so nothing depends on when the engine starts.
describe("PathShell (React Native) — validateWhen is a render input", () => {
  const formPath: PathDefinition = {
    id: "p",
    steps: [
      { id: "step-a", title: "Step A", fieldErrors: () => ({ name: "Required" }) },
      { id: "step-b", title: "Step B" },
    ],
  };
  function StepA() {
    const { showErrors } = usePathContext();
    return createElement("span", { "data-testid": "show" }, String(showErrors));
  }
  const shell = (props: Record<string, unknown>) =>
    createElement(PathShell, {
      path: formPath,
      validationDisplay: "summary",
      steps: { "p:step-a": createElement(StepA), "p:step-b": createElement("span", null, "B") },
      ...props,
    } as never);

  it("shows errors on an engine started after mount, without touching the engine", async () => {
    const engine = new PathEngine();
    await act(async () => render(shell({ engine, validateWhen: true })));
    await act(() => engine.start(formPath));

    expect(screen.getByText("Required")).not.toBeNull();
    expect(screen.getByTestId("show").textContent).toBe("true");
    expect(engine.snapshot()!.hasValidated).toBe(false);
  });

  it("hides the errors again when validateWhen goes false", async () => {
    const { rerender } = await act(async () => render(shell({ validateWhen: true })));
    expect(screen.getByText("Required")).not.toBeNull();

    await act(async () => rerender(shell({ validateWhen: false })));
    expect(screen.queryByText("Required")).toBeNull();
    expect(screen.getByTestId("show").textContent).toBe("false");
  });

  it("shows errors once the user attempts Next, with validateWhen false", async () => {
    await act(async () => render(shell({ validateWhen: false })));
    expect(screen.getByTestId("show").textContent).toBe("false");
    await act(async () => nextButton().click());
    expect(screen.getByTestId("show").textContent).toBe("true");
    expect(screen.getByText("Required")).not.toBeNull();
  });
});

// ---------------------------------------------------------------------------
// Custom header visibility (review finding A7 — same drift as Solid)
// ---------------------------------------------------------------------------

describe("PathShell (React Native) — custom header visibility", () => {
  const renderHeader = (s: { stepIndex: number }) =>
    createElement("span", { "data-testid": "custom-header" }, `Step ${s.stepIndex + 1}`);

  it("renders a custom header for a single-step path", async () => {
    await renderShell({ id: "s", steps: [{ id: "only" }] }, { renderHeader });
    expect(screen.queryByTestId("custom-header")).not.toBeNull();
  });

  it("hides a custom header when hideProgress is set", async () => {
    await renderShell({ id: "m", steps: [{ id: "a" }, { id: "b" }] }, { renderHeader, hideProgress: true });
    expect(screen.queryByTestId("custom-header")).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// restoreKey — remount restores without re-running hooks or losing state
// ---------------------------------------------------------------------------

describe("PathShell (React Native) — restoreKey remount fidelity", () => {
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
    function Host() {
      return createElement(PathShell, {
        path: inner,
        restoreKey: "inner",
        validationDisplay: "summary",
        steps: {
          "inner:inner-a": createElement("span", null, "Inner Content A"),
          "inner:inner-b": createElement("span", null, "Inner Content B"),
        },
      } as any);
    }
    await act(async () =>
      render(
        createElement(PathShell, {
          path: outer,
          labels: { next: "OuterNext", back: "OuterBack" },
          steps: { "outer:host": createElement(Host), "outer:after": createElement("span", null, "After") },
        } as any)
      )
    );
    expect(enterA).toHaveBeenCalledTimes(1);

    const press = (re: RegExp) =>
      act(async () => {
        (screen.getByText(re).closest("button") as HTMLButtonElement).click();
      });
    await press(/^Next →$/);
    expect(screen.getByText("Inner Content B")).not.toBeNull();
    await press(/^Complete$/);
    expect(screen.getByText("City required")).not.toBeNull();

    await press(/OuterNext/);
    expect(screen.getByText("After")).not.toBeNull();
    await press(/OuterBack/);

    expect(screen.getByText("Inner Content B")).not.toBeNull();
    expect(screen.getByText("City required")).not.toBeNull();
    expect(enterA).toHaveBeenCalledTimes(1);
    expect(leaveA).toHaveBeenCalledTimes(1);
    expect(enterB).toHaveBeenCalledTimes(1);
  });

  // The value under restoreKey is { data, serializedState } (N7).
  const twoTabs: PathDefinition = { id: "inner", steps: [{ id: "inner-a" }, { id: "inner-b" }] };
  const outerOne: PathDefinition = { id: "outer", steps: [{ id: "host" }] };
  function InnerA() {
    const { snapshot } = usePathContext();
    return createElement("span", null, `Inner Content A ${String(snapshot.data.city)}`);
  }
  async function mountNested(
    outerData: Record<string, unknown>,
    onOuter?: (data: unknown, isDirty: boolean) => void
  ) {
    function Host() {
      const outerCtx = usePathContext();
      onOuter?.(outerCtx.snapshot.data.inner, outerCtx.snapshot.isDirty);
      return createElement(PathShell, {
        path: twoTabs,
        restoreKey: "inner",
        initialData: { city: "Fresh" },
        steps: {
          "inner:inner-a": createElement(InnerA),
          "inner:inner-b": createElement("span", null, "Inner Content B"),
        },
      } as never);
    }
    await act(async () =>
      render(
        createElement(PathShell, {
          path: outerOne,
          hideFooter: true,
          initialData: outerData,
          steps: { "outer:host": createElement(Host) },
        } as never)
      )
    );
  }

  it("stores only the inner data and its serialized state under restoreKey, which is not an edit of the outer step", async () => {
    let stored: RestoreKeyValue | undefined;
    let outerIsDirty: boolean | undefined;
    await mountNested({}, (v, isDirty) => {
      stored = v as RestoreKeyValue;
      outerIsDirty = isDirty;
    });
    await act(async () => {
      (screen.getByText(/^Next →$/).closest("button") as HTMLButtonElement).click();
    });
    expect(screen.getByText("Inner Content B")).not.toBeNull();
    expect(Object.keys(stored!).sort()).toEqual(["data", "serializedState"]);
    expect(stored!.data).toEqual({ city: "Fresh" });
    expect(stored!.serializedState.currentStepId).toBe("inner-b");
    expect(outerIsDirty).toBe(false);
  });

  it("starts the inner path fresh from a stored value without serializedState (written before 0.13)", async () => {
    const legacyEngine = new PathEngine();
    await legacyEngine.start(twoTabs, { city: "Old" });
    await legacyEngine.next();
    await mountNested({ inner: legacyEngine.snapshot() });

    expect(screen.getByText("Inner Content A Fresh")).not.toBeNull();
    expect(screen.queryByText("Inner Content B")).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// Sub-path progress, warning gating, completion header (review: RN shell drift)
// ---------------------------------------------------------------------------

describe("PathShell (React Native) — step templates are keyed pathId:stepId", () => {
  it("a parent and a sub-path that share a step id each render their own template", async () => {
    const sub: PathDefinition = { id: "sub", steps: [{ id: "details" }] };
    function Launcher() {
      const { startSubPath } = usePathContext();
      return createElement("button", { onClick: () => startSubPath(sub) }, "launch");
    }
    const parent: PathDefinition = { id: "parent", steps: [{ id: "details" }, { id: "end" }] };
    const steps = {
      "parent:details": createElement("div", null, "Parent details", createElement(Launcher)),
      "parent:end": createElement("span", null, "End"),
      "sub:details": createElement("span", null, "Sub details"),
    };
    await act(async () => render(createElement(PathShell, { path: parent, steps } as any)));
    expect(screen.queryByText("Parent details")).not.toBeNull();

    await act(async () => {
      screen.getByText("launch").click();
    });
    expect(screen.queryByText("Sub details")).not.toBeNull();
    expect(screen.queryByText("Parent details")).toBeNull();

    await act(async () => {
      nextButton().click();
    });
    expect(screen.queryByText("Parent details")).not.toBeNull();
    expect(screen.queryByText("Sub details")).toBeNull();
  });

  it("a StepChoice renders the selected inner step's template, not one keyed by the choice id", async () => {
    const path: PathDefinition = {
      id: "p",
      steps: [{ id: "pick", select: () => "form-b", steps: [{ id: "form-a" }, { id: "form-b" }] }],
    };
    const steps = {
      "p:pick": createElement("span", null, "Choice"),
      "p:form-b": createElement("span", null, "Form B"),
    };
    await act(async () => render(createElement(PathShell, { path, steps } as any)));
    expect(screen.queryByText("Form B")).not.toBeNull();
    expect(screen.queryByText("Choice")).toBeNull();
  });
});

describe("PathShell (React Native) — sub-path progress layout", () => {
  const child: PathDefinition = { id: "child", steps: [{ id: "c1" }, { id: "c2" }] };
  function Launcher() {
    const { startSubPath } = usePathContext();
    return createElement("button", { onClick: () => startSubPath(child) }, "launch");
  }
  const parent: PathDefinition = { id: "parent", steps: [{ id: "p1" }, { id: "p2" }] };
  const steps = {
    "parent:p1": createElement(Launcher),
    "parent:p2": createElement("span", null, "P2"),
    "child:c1": createElement("span", null, "C1"),
    "child:c2": createElement("span", null, "C2"),
  };

  async function mountAndLaunch(props: Record<string, unknown> = {}) {
    await act(async () => render(createElement(PathShell, { path: parent, steps, ...props } as any)));
    await act(async () => {
      screen.getByText("launch").click();
    });
    expect(screen.getByText("C1")).not.toBeNull();
  }

  it("shows the root path's progress above the active path's dots while a sub-path runs (merged)", async () => {
    await mountAndLaunch();
    expect(screen.queryByTestId("pw-root-progress")).not.toBeNull();
    expect(screen.queryByTestId("pw-progress")).not.toBeNull();
  });

  it('progressLayout="activeOnly" hides the root bar', async () => {
    await mountAndLaunch({ progressLayout: "activeOnly" });
    expect(screen.queryByTestId("pw-root-progress")).toBeNull();
    expect(screen.queryByTestId("pw-progress")).not.toBeNull();
  });

  it('progressLayout="rootOnly" hides the active dots', async () => {
    await mountAndLaunch({ progressLayout: "rootOnly" });
    expect(screen.queryByTestId("pw-root-progress")).not.toBeNull();
    expect(screen.queryByTestId("pw-progress")).toBeNull();
  });
});

describe("PathShell (React Native) — warnings follow validationDisplay", () => {
  const path: PathDefinition = {
    id: "w",
    steps: [{ id: "a", fieldWarnings: () => ({ email: "Looks like a typo" }) }, { id: "b" }],
  };
  it("shows warnings in the summary by default", async () => {
    await renderShell(path);
    expect(screen.queryByText("Looks like a typo")).not.toBeNull();
  });
  it('does not render them when validationDisplay="inline"', async () => {
    await renderShell(path, { validationDisplay: "inline" });
    expect(screen.queryByText("Looks like a typo")).toBeNull();
  });
});

describe("PathShell (React Native) — completion panel", () => {
  const two: PathDefinition = { id: "c", steps: [{ id: "a" }, { id: "b" }] };
  it("keeps the progress header above the completion panel", async () => {
    await renderShell(two);
    await act(async () => {
      nextButton().click();
    });
    await act(async () => {
      nextButton().click();
    });
    expect(screen.getByText("All done.")).not.toBeNull();
    expect(screen.queryByTestId("pw-progress")).not.toBeNull();
  });
  it("hides it under hideProgress", async () => {
    await renderShell(two, { hideProgress: true });
    await act(async () => {
      nextButton().click();
    });
    await act(async () => {
      nextButton().click();
    });
    expect(screen.getByText("All done.")).not.toBeNull();
    expect(screen.queryByTestId("pw-progress")).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// restoreKey — a sub-path opened inside the nested shell (B-035)
// ---------------------------------------------------------------------------

describe("PathShell (React Native) — restoreKey with a sub-path", () => {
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
      "span",
      null,
      `Details ${String(snapshot.data.name)} ${String(snapshot.data.sku)}`,
      createElement("button", { onClick: () => void startSubPath(product, { sku: "A1" }) }, "AddProduct")
    );
  }
  function Product() {
    return createElement("span", null, `Product ${String(usePathContext().snapshot.data.sku)}`);
  }
  function After() {
    const { details: stored } = usePathContext().snapshot.data;
    return createElement("span", null, `After ${JSON.stringify((stored as RestoreKeyValue).data)}`);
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
describe("PathShell (React Native) — a custom header is the only progress shown", () => {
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
    const renderHeader = () => createElement("span", { "data-testid": "custom-header" });
    const step = createElement("span");
    const steps = { "parent:p1": step, "parent:p2": step, "child:c1": step, "child:c2": step };
    const props = { engine, path: parent, steps, renderHeader };
    await act(async () => render(createElement(PathShell, props)));
  }

  it("while a sub-path is open", async () => {
    await mountWith(await inSubPath());
    expect(screen.queryAllByTestId("custom-header")).toHaveLength(1);
    expect(screen.queryByTestId("pw-root-progress")).toBeNull();
    expect(screen.queryByTestId("pw-progress")).toBeNull();
  });

  it("when the path has finished", async () => {
    await mountWith(await finished());
    expect(screen.queryAllByTestId("custom-header")).toHaveLength(1);
    expect(screen.queryByTestId("pw-root-progress")).toBeNull();
    expect(screen.queryByTestId("pw-progress")).toBeNull();
  });
});
