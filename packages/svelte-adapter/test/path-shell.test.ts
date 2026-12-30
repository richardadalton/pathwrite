// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createRawSnippet, mount, unmount, flushSync } from "svelte";
import { PathEngine } from "@daltonr/pathwrite-core";
import type { PathDefinition, RestoreKeyValue } from "@daltonr/pathwrite-core";
import PathShell from "../src/PathShell.svelte";
import StepA from "./fixtures/StepA.svelte";
import StepB from "./fixtures/StepB.svelte";
import ShowErrors from "./fixtures/ShowErrors.svelte";
import { validateWhenProps } from "./fixtures/validate-when-props.svelte";

// Mounted with Svelte's own mount() rather than @testing-library/svelte: that
// library's props helper is itself a .svelte.js module under node_modules,
// which the Svelte plugin does not compile in this setup.
let container: HTMLDivElement;
let instance: Record<string, unknown> | undefined;

beforeEach(() => {
  container = document.createElement("div");
  document.body.appendChild(container);
});

afterEach(() => {
  if (instance) unmount(instance);
  instance = undefined;
  container.remove();
});

function render(props: Record<string, unknown>) {
  instance = mount(PathShell, { target: container, props: props as any });
  flushSync();
  return { container };
}

const tick = async () => {
  await new Promise((r) => setTimeout(r, 0));
  flushSync();
};

// ---------------------------------------------------------------------------
// validateWhen already true at mount (review finding A3)
// ---------------------------------------------------------------------------

describe("PathShell (Svelte) — validateWhen true at mount", () => {
  it("shows the validation summary straight after mounting", async () => {
    const path: PathDefinition = {
      id: "p",
      steps: [
        { id: "step-a", title: "Step A", fieldErrors: () => ({ name: "Required" }) },
        { id: "step-b", title: "Step B" },
      ],
    };
    render({
      path,
      validateWhen: true,
      validationDisplay: "summary",
      steps: { "p:step-a": StepA, "p:step-b": StepB },
    });
    await tick();
    await tick();
    expect(container.querySelector(".step-a")).not.toBeNull();
    expect(container.querySelector(".pw-shell__validation")).not.toBeNull();
    expect(container.textContent).toContain("Required");
  });
});

// validateWhen is a render input (N6): the shell passes it to its step
// components as context.showErrors and reads it for its own summary. It never
// calls validate(), so nothing depends on when the engine starts.
describe("PathShell (Svelte) — validateWhen is a render input", () => {
  const formPath: PathDefinition = {
    id: "p",
    steps: [
      { id: "step-a", title: "Step A", fieldErrors: () => ({ name: "Required" }) },
      { id: "step-b", title: "Step B" },
    ],
  };
  const mountForm = (validateWhen: boolean, engine?: PathEngine) => {
    const props = validateWhenProps(validateWhen, {
      path: formPath,
      ...(engine ? { engine } : {}),
      validationDisplay: "summary",
      steps: { "p:step-a": ShowErrors, "p:step-b": StepB },
    });
    render(props);
    return props;
  };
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
    const props = mountForm(true);
    await tick();
    expect(container.textContent).toContain("Required");

    props.validateWhen = false;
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
// restart() from the completion panel (review finding A8 — the shell called
// restart(path, initialData) against a zero-argument signature)
// ---------------------------------------------------------------------------

describe("PathShell (Svelte) — restart from the completion panel", () => {
  it("Start over restarts from step 1 with the original initial data", async () => {
    const path: PathDefinition = { id: "p", steps: [{ id: "step-a" }, { id: "step-b" }] };
    render({ path, initialData: { name: "Ada" }, steps: { "p:step-a": StepA, "p:step-b": StepB } });
    await tick();
    (container.querySelector(".pw-shell__btn--next") as HTMLButtonElement).click();
    await tick();
    (container.querySelector(".pw-shell__btn--next") as HTMLButtonElement).click();
    await tick();
    expect(container.querySelector(".pw-shell__completion")).not.toBeNull();

    (container.querySelector(".pw-shell__completion-restart") as HTMLButtonElement).click();
    await tick();
    expect(container.querySelector(".pw-shell__completion")).toBeNull();
    expect(container.querySelector(".step-a")).not.toBeNull();
  });
});

// ---------------------------------------------------------------------------
// restoreKey — remount restores without re-running hooks or losing state
// ---------------------------------------------------------------------------

import InnerHost from "./fixtures/InnerHost.svelte";
import AfterStep from "./fixtures/AfterStep.svelte";
import TabsHost from "./fixtures/TabsHost.svelte";
import { calls, outerSeen, resetCalls, twoTabs } from "./fixtures/nested-fixture";

describe("PathShell (Svelte) — restoreKey remount fidelity", () => {
  const click = async (label: string) => {
    const btn = Array.from(container.querySelectorAll("button")).find((b) => b.textContent?.trim() === label);
    expect(btn, `button "${label}"`).toBeDefined();
    (btn as HTMLButtonElement).click();
    await tick();
  };

  it("a remounted inner shell resumes where it was: no hooks re-fire, attempted state survives", async () => {
    resetCalls();
    const outer: PathDefinition = { id: "outer", steps: [{ id: "host" }, { id: "after" }] };
    render({
      path: outer,
      labels: { next: "OuterNext", back: "OuterBack" },
      steps: { "outer:host": InnerHost, "outer:after": AfterStep },
    });
    await tick();
    expect(calls.enterA).toBe(1);

    await click("InnerNext");
    expect(container.querySelector(".step-b")).not.toBeNull();
    await click("InnerComplete");
    expect(container.textContent).toContain("City required");
    expect(calls.leaveA).toBe(1);
    expect(calls.enterB).toBe(1);

    await click("OuterNext");
    expect(container.querySelector(".after")).not.toBeNull();
    expect(container.querySelector(".step-b")).toBeNull();
    await click("OuterBack");

    expect(container.querySelector(".step-b")).not.toBeNull();
    expect(container.textContent).toContain("City required");
    expect(calls).toEqual({ enterA: 1, leaveA: 1, enterB: 1 });
  });

  // The value under restoreKey is { data, serializedState } (N7).
  const outerOne: PathDefinition = { id: "outer", steps: [{ id: "host" }] };

  it("stores only the inner data and its serialized state under restoreKey, which is not an edit of the outer step", async () => {
    render({ path: outerOne, hideFooter: true, steps: { "outer:host": TabsHost } });
    await tick();
    await click("InnerNext");
    expect(container.querySelector(".step-b")).not.toBeNull();
    const stored = outerSeen.stored() as RestoreKeyValue;
    expect(Object.keys(stored).sort()).toEqual(["data", "serializedState"]);
    expect(stored.data).toEqual({ city: "Fresh" });
    expect(stored.serializedState.currentStepId).toBe("inner-b");
    expect(outerSeen.isDirty()).toBe(false);
  });

  it("starts the inner path fresh from a stored value without serializedState (written before 0.13)", async () => {
    const legacyEngine = new PathEngine();
    await legacyEngine.start(twoTabs, { city: "Old" });
    await legacyEngine.next();
    render({
      path: outerOne,
      hideFooter: true,
      initialData: { inner: legacyEngine.snapshot() },
      steps: { "outer:host": TabsHost },
    });
    await tick();
    await tick();
    expect(container.textContent).toContain("Inner Content A Fresh");
    expect(container.querySelector(".step-b")).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// A late engine prop is adopted (review: late `engine` prop ignored)
// ---------------------------------------------------------------------------

import LateEngineHost from "./fixtures/LateEngineHost.svelte";

describe("PathShell (Svelte) — late engine prop", () => {
  it("shows the empty state until the engine arrives, then renders and drives that engine", async () => {
    const started = new PathEngine();
    await started.start({ id: "late", steps: [{ id: "step-a" }, { id: "step-b" }] }, { name: "restored" });
    instance = mount(LateEngineHost, { target: container });
    flushSync();
    await tick();
    expect(container.textContent).toContain("No active path");

    (instance as { setEngine: (e: PathEngine) => void }).setEngine(started);
    flushSync();
    await tick();
    expect(container.querySelector(".step-a")).not.toBeNull();

    (container.querySelector(".pw-shell__btn--next") as HTMLButtonElement).click();
    await tick();
    expect(started.snapshot()?.stepId).toBe("step-b");
    expect(container.querySelector(".step-b")).not.toBeNull();
  });
});

// ---------------------------------------------------------------------------
// Step keys are `pathId:stepId` — a parent and a sub-path can share a step id
// ---------------------------------------------------------------------------

describe("PathShell (Svelte) — step keys", () => {
  it("a parent and a sub-path that share a step id each render their own component", async () => {
    const engine = new PathEngine();
    await engine.start({ id: "parent", steps: [{ id: "details" }, { id: "review" }] });
    render({ engine, autoStart: false, steps: { "parent:details": StepA, "sub:details": StepB } });
    await tick();
    expect(container.querySelector(".step-a")).not.toBeNull();

    await engine.startSubPath({ id: "sub", steps: [{ id: "details" }] });
    await tick();
    expect(container.querySelector(".step-b")).not.toBeNull();
    expect(container.querySelector(".step-a")).toBeNull();

    await engine.previous();
    await tick();
    expect(container.querySelector(".step-a")).not.toBeNull();
    expect(container.querySelector(".step-b")).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// Busy while a navigation is in flight (workstream 1): the shell reads
// snapshot.pending, because status stays "idle" until the navigation commits.
// ---------------------------------------------------------------------------

describe("PathShell (Svelte) — busy while a navigation is in flight", () => {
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

    render({ path: held, steps: { "held:a": StepA, "held:b": StepB } });
    await tick();
    const next = () => container.querySelector(".pw-shell__btn--next") as HTMLButtonElement;
    expect(next().disabled).toBe(false);

    next().click();
    await tick();
    expect(next().disabled).toBe(true);
    expect(next().classList.contains("pw-shell__btn--loading")).toBe(true);
    expect(container.querySelector(".step-a")).not.toBeNull();

    release();
    await tick();
    await tick();
    expect(container.querySelector(".step-b")).not.toBeNull();
    expect(next().disabled).toBe(false);
    expect(next().classList.contains("pw-shell__btn--loading")).toBe(false);
  });
});

// The progress options are about the default bars. A header you wrote is yours
// to hide, as in the other shells.
describe("PathShell (Svelte) — custom header visibility", () => {
  const header = createRawSnippet(() => ({ render: () => `<div class="custom-header">Mine</div>` }));
  const path: PathDefinition = { id: "p", steps: [{ id: "step-a" }, { id: "step-b" }] };
  const steps = { "p:step-a": StepA, "p:step-b": StepB };

  it.each([
    [{ progressLayout: "rootOnly" }, true],
    [{ progressLayout: "activeOnly" }, true],
    [{ hideProgress: true }, false],
    [{ layout: "tabs" }, false],
  ])("with %o, shown: %s", async (props, shown) => {
    render({ path, steps, header, ...props });
    await tick();
    expect(container.querySelector(".custom-header") !== null).toBe(shown);
  });

  it("rootOnly still hides the default header", async () => {
    render({ path, steps, progressLayout: "rootOnly" });
    await tick();
    expect(container.querySelector(".pw-shell__header")).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// restoreKey — a sub-path opened inside the nested shell (B-035)
// ---------------------------------------------------------------------------

import SubPathHost from "./fixtures/SubPathHost.svelte";
import StoredDetailsStep from "./fixtures/StoredDetailsStep.svelte";

describe("PathShell (Svelte) — restoreKey with a sub-path", () => {
  it("comes back to an unfinished sub-path, and keeps one finished just before leaving", async () => {
    render({
      path: { id: "outer", steps: [{ id: "host" }, { id: "after" }] } satisfies PathDefinition,
      labels: { next: "OuterNext", back: "OuterBack" },
      steps: { "outer:host": SubPathHost, "outer:after": StoredDetailsStep },
    });
    await tick();
    const click = async (label: string) => {
      const button = Array.from(container.querySelectorAll("button")).find(
        (b) => b.textContent?.trim() === label
      );
      expect(button, `button "${label}"`).toBeDefined();
      button!.click();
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
describe("PathShell (Svelte) — a custom header is the only progress shown", () => {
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
    const header = createRawSnippet(() => ({ render: () => `<div class="custom-header"></div>` }));
    const steps = { "parent:p1": StepA, "parent:p2": StepB, "child:c1": StepA, "child:c2": StepB };
    render({ path: parent, engine, steps, header });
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
