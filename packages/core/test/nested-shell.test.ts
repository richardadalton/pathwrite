import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import fc from "fast-check";
import {
  nestedShellState,
  PathEngine,
  restoreNestedShell,
  type PathDefinition,
  type RestoreKeyValue,
} from "../src/index";

/** Stands in for the shells: keeps the slot in the outer path's data up to date, as JSON. */
function nestedShell(path: PathDefinition, engine = new PathEngine()) {
  const shell = {
    engine,
    slot: null as RestoreKeyValue | null,
    /** The shell is removed, and later shown again. */
    comeBack: () => restoreNestedShell(path, JSON.parse(JSON.stringify(shell.slot))),
  };
  engine.subscribe((event) => {
    shell.slot = nestedShellState(event, engine, path) ?? shell.slot;
  });
  return shell;
}

let warn: ReturnType<typeof vi.spyOn>;
beforeEach(() => void (warn = vi.spyOn(console, "warn").mockImplementation(() => {})));
afterEach(() => warn.mockRestore());

const supplier: PathDefinition = { id: "supplier", steps: [{ id: "company" }, { id: "contact" }] };
const product: PathDefinition = {
  id: "product",
  steps: [{ id: "sku", onSubPathComplete: (_id, data) => ({ supplier: data.company }) }, { id: "price" }],
  subPaths: [supplier],
};
const contact: PathDefinition = { id: "contact", steps: [{ id: "email" }] };
const details: PathDefinition = {
  id: "details",
  steps: [
    { id: "personal" },
    {
      id: "products",
      onSubPathComplete: (_id, data, { data: own }) => ({
        products: [...((own.products as unknown[]) ?? []), data],
      }),
    },
    { id: "contacts", onSubPathComplete: (_id, data) => ({ email: data.email }) },
  ],
  subPaths: [product, contact],
};

describe("a nested shell that is left and shown again", () => {
  it("comes back to an unfinished sub-path, with its parent intact underneath", async () => {
    const shell = nestedShell(details);
    await shell.engine.start(details, { name: "Ted" });
    await shell.engine.next();
    await shell.engine.startSubPath(product);
    await shell.engine.setData("sku", "A1");

    // The slot's data is the shell's own path's: no half-entered product in it.
    expect(shell.slot?.data).toEqual({ name: "Ted" });

    const engine = shell.comeBack()!;
    expect(engine.snapshot()).toMatchObject({ pathId: "product", stepId: "sku", data: { sku: "A1" } });
    await engine.next();
    await engine.next(); // completes it
    expect(engine.snapshot()).toMatchObject({
      pathId: "details",
      stepId: "products",
      data: { name: "Ted", products: [{ sku: "A1" }] },
    });
    expect(warn).not.toHaveBeenCalled();
  });

  it("keeps a sub-path that was finished just before leaving", async () => {
    const shell = nestedShell(details);
    await shell.engine.start(details, { name: "Ted" });
    await shell.engine.goToStep("contacts");
    await shell.engine.startSubPath(contact, { email: "ted@example.com" });
    await shell.engine.next(); // completes it

    expect(shell.slot?.data).toEqual({ name: "Ted", email: "ted@example.com" });
    expect(shell.comeBack()!.snapshot()).toMatchObject({
      pathId: "details",
      stepId: "contacts",
      data: { name: "Ted", email: "ted@example.com" },
    });
  });

  it("is always as it was left, however the user moves and however deep they go", async () => {
    const reached = { depth1: 0, depth2: 0, finished: 0, cancelled: 0 };
    const action = fc.oneof(
      fc.record({ do: fc.constant("set" as const), value: fc.nat(9) }),
      fc.record({ do: fc.constantFrom("next", "previous", "open", "cancel", "tab") })
    );
    await fc.assert(
      fc.asyncProperty(fc.array(action, { maxLength: 25 }), async (actions) => {
        const shell = nestedShell(details);
        const { engine } = shell;
        await engine.start(details, {});
        for (const act of actions) {
          const { pathId, nestingLevel, status } = engine.snapshot()!;
          if (status === "completed") break;
          if (act.do === "set") await engine.setData(`${pathId}-field`, (act as { value: number }).value);
          else if (act.do === "next") await engine.next();
          else if (act.do === "previous" && !engine.snapshot()!.isFirstStep) await engine.previous();
          else if (act.do === "tab" && nestingLevel === 0) await engine.goToStep("contacts");
          else if (act.do === "cancel" && nestingLevel > 0) await engine.cancel();
          else if (act.do === "open" && pathId === "details")
            await engine.startSubPath(engine.snapshot()!.stepId === "contacts" ? contact : product);
          else if (act.do === "open" && pathId === "product") await engine.startSubPath(supplier);

          const now = engine.snapshot()!.nestingLevel;
          if (now === 1) reached.depth1++;
          if (now === 2) reached.depth2++;
          if (now < nestingLevel) reached[act.do === "cancel" ? "cancelled" : "finished"]++;

          const left = engine.exportState()!;
          expect(shell.slot?.data).toEqual((left.pathStack[0] ?? left).data);
          expect(shell.comeBack()!.exportState()).toEqual(left);
        }
      }),
      { numRuns: 500 }
    );
    for (const [name, count] of Object.entries(reached))
      expect(count, `no generated run reached: ${name}`).toBeGreaterThan(0);
  });

  describe("when a sub-path is not listed in subPaths", () => {
    it("goes back to the step that opened it, and says which one is missing", async () => {
      const forgot: PathDefinition = { ...details, id: "forgot-one", subPaths: [contact] };
      const shell = nestedShell(forgot);
      await shell.engine.start(forgot, { name: "Ted" });
      await shell.engine.next();
      await shell.engine.startSubPath(product);

      // Said as soon as it is opened, and only once.
      await shell.engine.setData("sku", "A1");
      expect(warn).toHaveBeenCalledTimes(1);
      expect(warn.mock.calls[0][0]).toMatch(/"forgot-one" opened the sub-path "product"/);

      const engine = shell.comeBack()!;
      expect(engine.snapshot()).toMatchObject({
        pathId: "forgot-one",
        stepId: "products",
        nestingLevel: 0,
        data: { name: "Ted" },
      });
      expect(warn.mock.calls[1][0]).toMatch(/"product" could not be reopened/);
      await engine.previous();
      expect(engine.snapshot()?.stepId).toBe("personal");
    });

    it("loses only the levels it cannot reopen", async () => {
      const unlisting: PathDefinition = { ...product, id: "unlisting", subPaths: undefined };
      const root: PathDefinition = { ...details, subPaths: [unlisting] };
      const shell = nestedShell(root);
      await shell.engine.start(root, { name: "Ted" });
      await shell.engine.next();
      await shell.engine.startSubPath(unlisting, { sku: "A1" });
      await shell.engine.startSubPath(supplier, { company: "Acme" });

      const engine = shell.comeBack()!;
      expect(engine.snapshot()).toMatchObject({ pathId: "unlisting", nestingLevel: 1, data: { sku: "A1" } });
      await engine.cancel();
      expect(engine.snapshot()).toMatchObject({
        pathId: "details",
        stepId: "products",
        data: { name: "Ted" },
      });
    });
  });

  it.each([
    undefined,
    null,
    "text",
    {},
    { serializedState: null },
    { serializedState: "text" },
    { serializedState: {} },
    { serializedState: { version: 1, pathId: "renamed", currentStepIndex: 0, data: {}, pathStack: [] } },
  ])("has nothing to come back to in %j", (stored) => {
    expect(restoreNestedShell(details, stored)).toBeNull();
  });
});

describe("fromState() and subPaths", () => {
  async function deepState() {
    const engine = new PathEngine();
    await engine.start(details, {});
    await engine.next();
    await engine.startSubPath(product);
    await engine.startSubPath(supplier);
    return engine.exportState()!;
  }

  it("finds listed sub-paths at any depth", async () => {
    const engine = PathEngine.fromState(await deepState(), { details });
    expect(engine.snapshot()).toMatchObject({ pathId: "supplier", nestingLevel: 2 });
  });

  it("prefers a definition it was given to a listed one with the same id", async () => {
    const given: PathDefinition = { id: "supplier", steps: [{ id: "company", title: "Given" }] };
    const engine = PathEngine.fromState(await deepState(), { details, supplier: given });
    expect(engine.snapshot()).toMatchObject({ pathId: "supplier", stepTitle: "Given" });
  });

  it("still throws for a sub-path that is neither given nor listed", async () => {
    const state = await deepState();
    expect(() => PathEngine.fromState(state, { details: { ...details, subPaths: [] } })).toThrow(
      /"product" not found/
    );
  });

  it("allows a path that opens itself", async () => {
    const folder: PathDefinition = {
      id: "folder",
      steps: [{ id: "name" }],
      get subPaths() {
        return [folder];
      },
    };
    const engine = new PathEngine();
    await engine.start(folder, { name: "a" });
    await engine.startSubPath(folder, { name: "b" });
    await engine.startSubPath(folder, { name: "c" });
    const back = PathEngine.fromState(engine.exportState()!, { folder });
    expect(back.snapshot()).toMatchObject({ nestingLevel: 2, data: { name: "c" } });
  });
});

describe("isDirty of the outer path", () => {
  const outer: PathDefinition = { id: "outer", steps: [{ id: "form" }, { id: "after" }] };
  const inner: PathDefinition = { ...details, id: "inner" };

  /** An outer path, and a function that shows a nested shell in its current step. */
  async function setUp(outerPath = outer) {
    const outerEngine = new PathEngine();
    const started = outerEngine.start(outerPath, { title: "Mr" });
    const show = (path: PathDefinition, engine = new PathEngine()) => {
      engine.subscribe((event) => {
        const state = nestedShellState(event, engine, path);
        if (state) void outerEngine.setData("nested", state);
      });
      return engine;
    };
    return { outerEngine, started, show, isDirty: () => outerEngine.snapshot()!.isDirty };
  }

  it("is false when a nested shell appears, and while the user only looks around in it", async () => {
    const { started, show, isDirty } = await setUp();
    await started;
    const engine = show(inner);
    await engine.start(inner, { name: "Ted" });
    expect(isDirty()).toBe(false);
    await engine.goToStep("contacts");
    await engine.previous();
    expect(isDirty()).toBe(false);
  });

  it("is false after a slow start that adds data", async () => {
    const slow: PathDefinition = {
      id: "slow",
      steps: [{ id: "a", onEnter: async () => ({ city: await Promise.resolve("Cork") }) }],
    };
    const { started, show, isDirty } = await setUp();
    await started;
    const engine = show(slow);
    await engine.start(slow, {});
    expect(engine.snapshot()?.data).toEqual({ city: "Cork" });
    expect(isDirty()).toBe(false);
  });

  it("is false when the nested shell appears while the outer step is still loading", async () => {
    let loaded!: () => void;
    const loading = new Promise<void>((resolve) => (loaded = resolve));
    const { started, show, isDirty } = await setUp({
      id: "loading",
      steps: [{ id: "form", onEnter: () => loading }],
    });
    await show(inner).start(inner, { name: "Ted" });
    loaded();
    await started;
    expect(isDirty()).toBe(false);
  });

  it("is false for what was typed while the first step was loading, as for any other step", async () => {
    let loaded!: () => void;
    const loading = new Promise<void>((resolve) => (loaded = resolve));
    const engine = new PathEngine();
    const started = engine.start({ id: "p", steps: [{ id: "a", onEnter: () => loading }] }, {});
    await new Promise((resolve) => setTimeout(resolve));
    expect(engine.snapshot()?.pending?.action).toBe("start");
    await engine.setData("x", 7);
    loaded();
    await started;
    expect(engine.snapshot()).toMatchObject({ isDirty: false, data: { x: 7 } });
    await engine.setData("x", 8);
    await engine.resetStep();
    expect(engine.snapshot()?.data).toEqual({ x: 7 });
  });

  it("is true once the user changes something, and false again when it is put back", async () => {
    const { outerEngine, started, show, isDirty } = await setUp();
    await started;
    const engine = show(inner);
    await engine.start(inner, { name: "Ted" });
    await engine.setData("name", "Tess");
    expect(isDirty()).toBe(true);
    await engine.setData("name", "Ted");
    expect(isDirty()).toBe(false);
    await outerEngine.setData("title", "Dr");
    expect(isDirty()).toBe(true);
  });

  it("is true while a sub-path is open, whose data is not in the nested data yet", async () => {
    const { started, show, isDirty } = await setUp();
    await started;
    const engine = show(inner);
    await engine.start(inner, {});
    await engine.goToStep("products");
    await engine.startSubPath(product);
    await engine.setData("sku", "A1");
    expect(isDirty()).toBe(true);
    await engine.cancel();
    expect(isDirty()).toBe(false);
  });

  it("is still true after starting over, if that threw away what was there before", async () => {
    const { outerEngine, started, show, isDirty } = await setUp();
    await started;
    const first = show(inner);
    await first.start(inner, {});
    await first.setData("name", "Ted");
    await outerEngine.next();
    await outerEngine.previous();
    expect(isDirty()).toBe(false);

    const engine = show(inner, restoreNestedShell(inner, outerEngine.snapshot()!.data.nested)!);
    await engine.restart();
    expect(engine.snapshot()?.data).toEqual({});
    expect(isDirty()).toBe(true);
  });

  it("resetStep() goes back to what the nested shell started with", async () => {
    const { outerEngine, started, show, isDirty } = await setUp();
    await started;
    const engine = show(inner);
    await engine.start(inner, { name: "Ted" });
    await engine.setData("name", "Tess");
    await outerEngine.resetStep();
    expect(isDirty()).toBe(false);
    expect((outerEngine.snapshot()!.data.nested as RestoreKeyValue).data).toEqual({ name: "Ted" });
  });
});
