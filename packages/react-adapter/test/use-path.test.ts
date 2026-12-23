// @vitest-environment jsdom
import { createElement, useEffect } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { act, cleanup, render, renderHook, screen } from "@testing-library/react";

afterEach(() => cleanup());
import { PathData, PathDefinition, PathEngine, PathEvent } from "@daltonr/pathwrite-core";
import { usePath, PathProvider, PathShell, usePathContext } from "../src/index";
import type { UsePathOptions } from "../src/index";

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function threeStepPath(id = "main"): PathDefinition {
  return { id, steps: [{ id: "step1" }, { id: "step2" }, { id: "step3" }] };
}

function twoStepPath(id = "main"): PathDefinition {
  return { id, steps: [{ id: "step1" }, { id: "step2" }] };
}

// ---------------------------------------------------------------------------
// snapshot
// ---------------------------------------------------------------------------

describe("usePath — snapshot", () => {
  it("starts as null before any path is launched", () => {
    const { result } = renderHook(() => usePath());
    expect(result.current.snapshot).toBeNull();
  });

  it("returns the current step snapshot when a path starts", async () => {
    const { result } = renderHook(() => usePath());
    await act(() => result.current.start(twoStepPath()));
    expect(result.current.snapshot).toMatchObject({ pathId: "main", stepId: "step1" });
  });

  it("updates as navigation progresses", async () => {
    const { result } = renderHook(() => usePath());
    await act(() => result.current.start(twoStepPath()));
    expect(result.current.snapshot?.stepId).toBe("step1");
    await act(() => result.current.next());
    expect(result.current.snapshot?.stepId).toBe("step2");
  });

  it("returns completed snapshot when the path completes", async () => {
    const { result } = renderHook(() => usePath());
    await act(() => result.current.start(twoStepPath()));
    await act(() => result.current.next());
    await act(() => result.current.next());
    expect(result.current.snapshot?.status).toBe("completed");
  });

  it("returns null when the path is cancelled", async () => {
    const { result } = renderHook(() => usePath());
    await act(() => result.current.start(twoStepPath()));
    await act(() => result.current.cancel());
    expect(result.current.snapshot).toBeNull();
  });

  it("reflects the parent path snapshot after a sub-path completes", async () => {
    const { result } = renderHook(() => usePath());
    await act(() => result.current.start(twoStepPath("parent")));
    await act(() => result.current.next());
    await act(() => result.current.startSubPath(twoStepPath("sub")));
    expect(result.current.snapshot?.pathId).toBe("sub");

    await act(() => result.current.next());
    await act(() => result.current.next()); // complete sub → resume parent

    expect(result.current.snapshot).toMatchObject({ pathId: "parent", stepId: "step2" });
  });

  it("reflects the parent path snapshot after a sub-path is cancelled", async () => {
    const { result } = renderHook(() => usePath());
    await act(() => result.current.start(twoStepPath("parent")));
    await act(() => result.current.next());
    await act(() => result.current.startSubPath(twoStepPath("sub")));
    await act(() => result.current.cancel());
    expect(result.current.snapshot).toMatchObject({ pathId: "parent", stepId: "step2" });
  });

  it("includes initial data passed to start", async () => {
    const { result } = renderHook(() => usePath());
    await act(() => result.current.start(twoStepPath(), { owner: "test", value: 42 }));
    expect(result.current.snapshot?.data).toMatchObject({ owner: "test", value: 42 });
  });
});

// ---------------------------------------------------------------------------
// events (onEvent callback)
// ---------------------------------------------------------------------------

describe("usePath — events", () => {
  it("calls onEvent for stateChanged on start and navigation", async () => {
    const onEvent = vi.fn();
    const { result } = renderHook(() => usePath({ onEvent }));

    await act(() => result.current.start(twoStepPath()));
    await act(() => result.current.next());

    const stateChangedCount = onEvent.mock.calls.filter(
      (args) => (args[0] as PathEvent).type === "stateChanged"
    ).length;
    expect(stateChangedCount).toBeGreaterThanOrEqual(2);
  });

  it("calls onEvent with completed when the path finishes", async () => {
    const onEvent = vi.fn();
    const { result } = renderHook(() => usePath({ onEvent }));

    await act(() => result.current.start(twoStepPath()));
    await act(() => result.current.next());
    await act(() => result.current.next());

    expect(onEvent).toHaveBeenCalledWith(expect.objectContaining({ type: "completed", pathId: "main" }));
  });

  it("calls onEvent with cancelled when cancel is called", async () => {
    const onEvent = vi.fn();
    const { result } = renderHook(() => usePath({ onEvent }));

    await act(() => result.current.start(twoStepPath()));
    await act(() => result.current.cancel());

    expect(onEvent).toHaveBeenCalledWith(expect.objectContaining({ type: "cancelled", pathId: "main" }));
  });

  it("calls onEvent with resumed when a sub-path completes", async () => {
    const onEvent = vi.fn();
    const { result } = renderHook(() => usePath({ onEvent }));

    await act(() => result.current.start(twoStepPath("parent")));
    await act(() => result.current.startSubPath(twoStepPath("sub")));
    await act(() => result.current.next());
    await act(() => result.current.next());

    expect(onEvent).toHaveBeenCalledWith(
      expect.objectContaining({
        type: "resumed",
        resumedPathId: "parent",
        fromSubPathId: "sub",
      })
    );
  });

  it("uses the latest onEvent callback without re-subscribing", async () => {
    const firstCallback = vi.fn();
    const secondCallback = vi.fn();
    const { result, rerender } = renderHook((props: UsePathOptions) => usePath(props), {
      initialProps: { onEvent: firstCallback },
    });

    await act(() => result.current.start(twoStepPath()));
    expect(firstCallback).toHaveBeenCalled();
    expect(secondCallback).not.toHaveBeenCalled();

    firstCallback.mockClear();
    rerender({ onEvent: secondCallback });

    await act(() => result.current.next());
    expect(secondCallback).toHaveBeenCalled();
    expect(firstCallback).not.toHaveBeenCalled();
  });
});

// ---------------------------------------------------------------------------
// navigation methods
// ---------------------------------------------------------------------------

describe("usePath — navigation", () => {
  it("next() advances the step", async () => {
    const { result } = renderHook(() => usePath());
    await act(() => result.current.start(twoStepPath()));
    await act(() => result.current.next());
    expect(result.current.snapshot?.stepId).toBe("step2");
  });

  it("previous() goes back a step", async () => {
    const { result } = renderHook(() => usePath());
    await act(() => result.current.start(twoStepPath()));
    await act(() => result.current.next());
    await act(() => result.current.previous());
    expect(result.current.snapshot?.stepId).toBe("step1");
  });

  it("cancel() clears the active path", async () => {
    const { result } = renderHook(() => usePath());
    await act(() => result.current.start(twoStepPath()));
    await act(() => result.current.cancel());
    expect(result.current.snapshot).toBeNull();
  });

  it("setData() updates the value and is visible in the snapshot", async () => {
    const { result } = renderHook(() => usePath());
    await act(() => result.current.start(twoStepPath(), { label: "old" }));
    await act(() => result.current.setData("label", "new"));
    expect(result.current.snapshot?.data.label).toBe("new");
  });

  it("setData() is type-safe when TData generic is provided", async () => {
    interface StepData extends PathData {
      label: string;
      count: number;
    }
    const { result } = renderHook(() => usePath<StepData>());
    await act(() => result.current.start(twoStepPath(), { label: "old", count: 0 }));
    await act(() => result.current.setData("label", "new"));
    await act(() => result.current.setData("count", 99));
    expect(result.current.snapshot?.data.label).toBe("new");
    expect(result.current.snapshot?.data.count).toBe(99);
  });

  it("action callbacks are referentially stable across re-renders", async () => {
    const { result, rerender } = renderHook(() => usePath());
    const first = result.current;
    rerender();
    const second = result.current;

    expect(second.start).toBe(first.start);
    expect(second.startSubPath).toBe(first.startSubPath);
    expect(second.next).toBe(first.next);
    expect(second.previous).toBe(first.previous);
    expect(second.cancel).toBe(first.cancel);
    expect(second.setData).toBe(first.setData);
  });
});

// ---------------------------------------------------------------------------
// sub-path
// ---------------------------------------------------------------------------

describe("usePath — sub-path", () => {
  it("throws when startSubPath is called without an active path", () => {
    const { result } = renderHook(() => usePath());
    expect(() => result.current.startSubPath(twoStepPath())).toThrow();
  });

  it("sets the sub-path as the active snapshot", async () => {
    const { result } = renderHook(() => usePath());
    await act(() => result.current.start(twoStepPath("parent")));
    await act(() => result.current.startSubPath(twoStepPath("sub")));
    expect(result.current.snapshot?.pathId).toBe("sub");
  });
});

// ---------------------------------------------------------------------------
// goToStep
// ---------------------------------------------------------------------------

describe("usePath — goToStep", () => {
  it("jumps to the target step by ID", async () => {
    const { result } = renderHook(() => usePath());
    await act(() => result.current.start({ id: "w", steps: [{ id: "a" }, { id: "b" }, { id: "c" }] }));
    await act(() => result.current.goToStep("c"));
    expect(result.current.snapshot?.stepId).toBe("c");
  });

  it("goToStep callback is referentially stable across re-renders", () => {
    const { result, rerender } = renderHook(() => usePath());
    const first = result.current.goToStep;
    rerender();
    expect(result.current.goToStep).toBe(first);
  });
});

// ---------------------------------------------------------------------------
// goToStepChecked
// ---------------------------------------------------------------------------

describe("usePath — goToStepChecked", () => {
  it("navigates to the target step when the guard allows", async () => {
    const { result } = renderHook(() => usePath());
    await act(() => result.current.start({ id: "w", steps: [{ id: "a" }, { id: "b" }, { id: "c" }] }));
    await act(() => result.current.goToStepChecked("c"));
    expect(result.current.snapshot?.stepId).toBe("c");
  });

  it("blocks navigation when canMoveNext returns false", async () => {
    const { result } = renderHook(() => usePath());
    await act(() =>
      result.current.start({
        id: "w",
        steps: [{ id: "a", canMoveNext: () => ({ allowed: false }) }, { id: "b" }],
      })
    );
    await act(() => result.current.goToStepChecked("b"));
    expect(result.current.snapshot?.stepId).toBe("a");
  });

  it("goToStepChecked callback is referentially stable across re-renders", () => {
    const { result, rerender } = renderHook(() => usePath());
    const first = result.current.goToStepChecked;
    rerender();
    expect(result.current.goToStepChecked).toBe(first);
  });
});

// ---------------------------------------------------------------------------
// PathProvider + usePathContext
// ---------------------------------------------------------------------------

describe("PathProvider + usePathContext", () => {
  function Probe() {
    const { snapshot, next, cancel } = usePathContext();
    return createElement(
      "div",
      null,
      createElement("p", { "data-testid": "step" }, snapshot.stepId),
      createElement("button", { onClick: () => next() }, "next"),
      createElement("button", { onClick: () => cancel() }, "cancel")
    );
  }

  it("renders the fallback until the path has started, then the children with a non-null snapshot", async () => {
    const { container } = render(
      createElement(
        PathProvider,
        {
          path: twoStepPath(),
          fallback: createElement("p", null, "loading"),
        },
        createElement(Probe)
      )
    );
    // start() runs in an effect; before it resolves only the fallback is rendered
    expect(container.textContent).toContain("loading");
    await act(async () => {});
    expect(container.textContent).not.toContain("loading");
    expect(screen.getByTestId("step").textContent).toBe("step1");
  });

  it("children navigate through the context", async () => {
    render(createElement(PathProvider, { path: twoStepPath() }, createElement(Probe)));
    await act(async () => {});
    await act(async () => {
      screen.getByText("next").click();
    });
    expect(screen.getByTestId("step").textContent).toBe("step2");
  });

  it("shows the fallback again once the path is cancelled", async () => {
    const { container } = render(
      createElement(
        PathProvider,
        {
          path: twoStepPath(),
          fallback: createElement("p", null, "nothing active"),
        },
        createElement(Probe)
      )
    );
    await act(async () => {});
    await act(async () => {
      screen.getByText("cancel").click();
    });
    expect(container.textContent).toContain("nothing active");
    expect(screen.queryByTestId("step")).toBeNull();
  });

  it("adopts an engine the parent owns, never starts it, and gates children on its snapshot", async () => {
    const engine = new PathEngine();
    const { container } = render(
      createElement(
        PathProvider,
        {
          engine,
          fallback: createElement("p", null, "not started"),
        },
        createElement(Probe)
      )
    );
    expect(container.textContent).toContain("not started");
    await act(async () => {
      await engine.start(twoStepPath(), { name: "Ada" });
    });
    expect(screen.getByTestId("step").textContent).toBe("step1");
  });

  it("throws when given neither a path nor an engine", () => {
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    expect(() => render(createElement(PathProvider, null, createElement(Probe)))).toThrow(/path|engine/);
    spy.mockRestore();
  });

  it("throws when usePathContext is used outside a PathProvider", () => {
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    expect(() => renderHook(() => usePathContext())).toThrow(
      "usePathContext must be used within a <PathProvider>."
    );
    spy.mockRestore();
  });

  it("forwards onEvent from PathProvider props", async () => {
    const onEvent = vi.fn();
    render(createElement(PathProvider, { path: twoStepPath(), onEvent }, createElement(Probe)));
    await act(async () => {});
    expect(onEvent).toHaveBeenCalledWith(expect.objectContaining({ type: "stateChanged" }));
  });

  it("exposes services passed to PathProvider via usePathContext", async () => {
    const services = { greet: () => "hello" };
    let seen: typeof services | undefined;
    function ServicesProbe() {
      seen = usePathContext<PathData, typeof services>().services;
      return null;
    }
    render(createElement(PathProvider, { path: twoStepPath(), services }, createElement(ServicesProbe)));
    await act(async () => {});
    expect(seen).toBe(services);
    expect(seen!.greet()).toBe("hello");
  });
});

// ---------------------------------------------------------------------------
// cleanup on unmount
// ---------------------------------------------------------------------------

describe("usePath — cleanup", () => {
  it("does not throw when the component unmounts while a path is active", async () => {
    const { result, unmount } = renderHook(() => usePath());
    await act(() => result.current.start(twoStepPath()));
    expect(result.current.snapshot?.stepId).toBe("step1");
    expect(() => unmount()).not.toThrow();
  });
});

// ---------------------------------------------------------------------------
// restart
// ---------------------------------------------------------------------------

describe("usePath — restart()", () => {
  it("resets to step 1 from mid-flow", async () => {
    const { result } = renderHook(() => usePath());
    await act(() => result.current.start(twoStepPath()));
    await act(() => result.current.next());
    expect(result.current.snapshot?.stepId).toBe("step2");

    await act(() => result.current.restart());
    expect(result.current.snapshot?.stepId).toBe("step1");
  });

  it("restarts after completion (stayOnFinal)", async () => {
    const { result } = renderHook(() => usePath());
    await act(() => result.current.start(twoStepPath()));
    await act(() => result.current.next());
    await act(() => result.current.next());
    expect(result.current.snapshot?.status).toBe("completed");

    await act(() => result.current.restart());
    expect(result.current.snapshot?.stepId).toBe("step1");
  });

  it("returns to original initialData passed to start()", async () => {
    const { result } = renderHook(() => usePath());
    await act(() => result.current.start(twoStepPath(), { name: "Bob" }));
    await act(() => result.current.setData("name" as never, "Alice"));
    expect(result.current.snapshot?.data.name).toBe("Alice");

    await act(() => result.current.restart());
    expect(result.current.snapshot?.data.name).toBe("Bob");
  });
});

// ---------------------------------------------------------------------------
// external engine
// ---------------------------------------------------------------------------

describe("usePath — external engine", () => {
  it("seeds snapshot from a pre-started engine", async () => {
    const engine = new PathEngine();
    await engine.start(twoStepPath());

    const { result } = renderHook(() => usePath({ engine }));
    expect(result.current.snapshot).toMatchObject({ pathId: "main", stepId: "step1" });
  });

  it("follows navigation on the external engine", async () => {
    const engine = new PathEngine();
    await engine.start(twoStepPath());

    const { result } = renderHook(() => usePath({ engine }));
    await act(() => engine.next());
    expect(result.current.snapshot?.stepId).toBe("step2");
  });

  it("receives events from the external engine", async () => {
    const engine = new PathEngine();
    await engine.start(twoStepPath());

    const events: PathEvent[] = [];
    renderHook(() => usePath({ engine, onEvent: (e) => events.push(e) }));
    await act(() => engine.next());
    expect(events.some((e) => e.type === "stateChanged")).toBe(true);
  });

  it("reflects completed snapshot when the external engine completes", async () => {
    const engine = new PathEngine();
    await engine.start(twoStepPath());

    const { result } = renderHook(() => usePath({ engine }));
    await act(() => engine.next());
    await act(() => engine.next()); // completes
    expect(result.current.snapshot?.status).toBe("completed");
  });

  it("works with fromState-restored engines", async () => {
    const engine1 = new PathEngine();
    const pathDef = twoStepPath("test");
    await engine1.start(pathDef, { count: 5 });
    await engine1.next();
    const state = engine1.exportState()!;

    const engine2 = PathEngine.fromState(state, { test: pathDef });

    const { result } = renderHook(() => usePath({ engine: engine2 }));
    expect(result.current.snapshot?.stepId).toBe("step2");
    expect(result.current.snapshot?.data.count).toBe(5);
  });
});

// ---------------------------------------------------------------------------
// A late or swapped engine is adopted (review: late `engine` prop ignored)
// ---------------------------------------------------------------------------

describe("usePath — late / swapped engine", () => {
  it("adopts an engine passed on a later render and reports its snapshot", async () => {
    const late = new PathEngine();
    await late.start(twoStepPath(), { name: "late" });
    await late.next();

    const { result, rerender } = renderHook((props: { engine?: PathEngine }) => usePath(props), {
      initialProps: {},
    });
    expect(result.current.snapshot).toBeNull();

    rerender({ engine: late });
    expect(result.current.snapshot?.stepId).toBe("step2");
    expect(result.current.snapshot?.data.name).toBe("late");

    await act(() => result.current.previous());
    expect(late.snapshot()?.stepId).toBe("step1"); // actions go to the adopted engine
    expect(result.current.snapshot?.stepId).toBe("step1");
  });

  it("stops listening to the previous engine after a swap", async () => {
    const a = new PathEngine();
    await a.start(twoStepPath());
    const b = new PathEngine();
    await b.start(threeStepPath());
    const { result, rerender } = renderHook((props: { engine: PathEngine }) => usePath(props), {
      initialProps: { engine: a },
    });
    rerender({ engine: b });
    expect(result.current.snapshot?.stepCount).toBe(3);
    await act(async () => {
      await a.next();
    }); // the old engine moves on…
    expect(result.current.snapshot?.stepId).toBe("step1"); // …the hook does not follow it
  });
});

describe("PathShell — late engine prop", () => {
  it("shows the empty state until the engine arrives, then renders and drives that engine", async () => {
    const engine = new PathEngine();
    await engine.start(twoStepPath(), { name: "restored" });

    const steps = {
      "main:step1": createElement("div", null, "Content 1"),
      "main:step2": createElement("div", null, "Content 2"),
    };
    const { rerender } = render(
      createElement(PathShell, { path: twoStepPath(), autoStart: false, steps } as any)
    );
    expect(screen.getByText("No active path.")).toBeTruthy();

    await act(async () => {
      rerender(createElement(PathShell, { path: twoStepPath(), autoStart: false, engine, steps } as any));
    });
    expect(screen.getByText("Content 1")).toBeTruthy();

    await act(async () => screen.getByText("Next").click());
    expect(engine.snapshot()?.stepId).toBe("step2");
    expect(screen.getByText("Content 2")).toBeTruthy();
  });
});

// React runs a child's effects before its parent's, so a step that acts as it
// mounts does so before the hook above it has subscribed (B-034).
describe("usePath — a change made by a child as it mounts", () => {
  function MountEffectStep() {
    const { snapshot, setData } = usePathContext();
    useEffect(() => {
      void setData("name", "Ada");
    }, []);
    return createElement("p", null, `name: ${snapshot!.data.name}`);
  }

  it("is shown when the engine was already running", async () => {
    const engine = new PathEngine();
    await engine.start(twoStepPath(), { name: "nobody" });
    render(createElement(PathProvider, { engine }, createElement(MountEffectStep)));
    await act(async () => {});
    expect(engine.snapshot()!.data.name).toBe("Ada");
    expect(screen.queryByText("name: Ada")).not.toBeNull();
  });

  it("is shown when a running engine replaces another", async () => {
    const [first, second] = [new PathEngine(), new PathEngine()];
    await first.start(twoStepPath(), { name: "first" });
    await second.start(twoStepPath(), { name: "second" });
    const ui = (engine: PathEngine) =>
      createElement(
        PathProvider,
        { engine },
        createElement(MountEffectStep, { key: engine === first ? 1 : 2 })
      );
    const { rerender } = render(ui(first));
    await act(async () => {});
    rerender(ui(second));
    await act(async () => {});
    expect(second.snapshot()!.data.name).toBe("Ada");
    expect(screen.queryByText("name: Ada")).not.toBeNull();
  });
});
