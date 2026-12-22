import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { PathEngine, confirmThenCancel } from "@daltonr/pathwrite-core";
import type { PathDefinition, PathSnapshot } from "@daltonr/pathwrite-core";

/**
 * Confirming a cancel (docs/proposals/confirm-cancel.md): one example per row
 * of its rules table. The generated versions are in
 * confirm-cancel.properties.test.ts.
 */

const QUESTION = "Discard this application?";
const SUB_QUESTION = "Discard this address?";

const application: PathDefinition = {
  id: "application",
  confirmCancel: QUESTION,
  steps: [{ id: "details" }, { id: "review" }],
};
const address: PathDefinition = { id: "address", steps: [{ id: "street" }, { id: "town" }] };
const askedAddress: PathDefinition = { ...address, confirmCancel: SUB_QUESTION };

const deferred = <T = void>() => {
  let resolve!: (value: T) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<T>((res, rej) => ([resolve, reject] = [res, rej]));
  return { promise, resolve, reject };
};

/** A dialog whose questions stay open until the test answers them. */
function dialog() {
  const asked: { message: string; snapshot: PathSnapshot; answer: (yes: boolean) => void }[] = [];
  const confirm = (message: string, snapshot: PathSnapshot) => {
    const { promise, resolve } = deferred<boolean>();
    asked.push({ message, snapshot, answer: resolve });
    return promise;
  };
  return { asked, confirm };
}

async function started(path: PathDefinition = application) {
  const engine = new PathEngine();
  await engine.start(path, {});
  const cancel = vi.spyOn(engine, "cancel");
  return { engine, cancel };
}
const runOf = (engine: PathEngine) => {
  const id = engine.snapshot()?.runId;
  expect(id, "the snapshot has a runId").toEqual(expect.any(Number));
  return id as number;
};

describe("snapshot.runId", () => {
  it("is kept by edits, navigation, validate, suspend and resetStep", async () => {
    const { engine } = await started();
    const run = runOf(engine);
    await engine.setData("name", "Ada");
    await engine.next();
    expect(engine.snapshot()?.stepId).toBe("review");
    await engine.previous();
    engine.validate();
    await engine.resetStep();
    await engine.suspend();
    expect(runOf(engine)).toBe(run);
  });

  it("is kept by a failed navigation and its retry", async () => {
    let failures = 1;
    const { engine } = await started({
      id: "p",
      steps: [
        {
          id: "a",
          onLeave: async () => {
            if (failures-- > 0) throw new Error("offline");
          },
        },
        { id: "b" },
      ],
    });
    const run = runOf(engine);
    await engine.next();
    expect(engine.snapshot()?.status).toBe("error");
    expect(runOf(engine)).toBe(run);
    await engine.retry();
    expect(engine.snapshot()?.stepId).toBe("b");
    expect(runOf(engine)).toBe(run);
  });

  it("is new after start, restart and a reset completion, and kept by stayOnFinal", async () => {
    const { engine } = await started({
      ...application,
      completionBehaviour: "reset",
      steps: [{ id: "only" }],
    });
    const seen = [runOf(engine)];
    await engine.restart();
    seen.push(runOf(engine));
    await engine.next(); // completes, and starts again
    expect(engine.snapshot()?.status).toBe("idle");
    seen.push(runOf(engine));
    await engine.start(application, {});
    seen.push(runOf(engine));
    expect(new Set(seen).size).toBe(4);

    await engine.next();
    await engine.next();
    expect(engine.snapshot()?.status).toBe("completed");
    expect(runOf(engine)).toBe(seen[3]);
  });

  it("is new for each sub-path, and the parent's again when it ends", async () => {
    const { engine } = await started();
    const parent = runOf(engine);
    await engine.startSubPath(address);
    const first = runOf(engine);
    await engine.cancel();
    expect(runOf(engine)).toBe(parent);
    await engine.startSubPath(address);
    const second = runOf(engine);
    await engine.next();
    await engine.next();
    expect(engine.snapshot()?.pathId).toBe("application");
    expect(runOf(engine)).toBe(parent);
    expect(new Set([parent, first, second]).size).toBe(3);
  });

  it("stays the old path's while a start is pending over it", async () => {
    const { engine } = await started();
    const run = runOf(engine);
    const skip = deferred<boolean>();
    const starting = engine.start({
      id: "next",
      steps: [{ id: "x", shouldSkip: () => skip.promise }, { id: "y" }],
    });
    expect(engine.snapshot()).toMatchObject({ pathId: "application", pending: { action: "start" } });
    expect(runOf(engine)).toBe(run);
    skip.resolve(false);
    await starting;
    expect(runOf(engine)).not.toBe(run);
  });

  it("is not shared by two engines, saved, or carried over by a restore", async () => {
    const { engine } = await started();
    const { engine: other } = await started();
    await engine.startSubPath(address);
    const state = engine.exportState()!;
    expect(JSON.stringify(state)).not.toContain("runId");
    const restored = PathEngine.fromState(state, { application, address });
    const ids = [runOf(engine), runOf(other), runOf(restored)];
    await restored.cancel();
    ids.push(runOf(restored));
    await engine.cancel();
    ids.push(runOf(engine));
    expect(new Set(ids).size).toBe(5);
  });
});

describe("snapshot.confirmCancel", () => {
  it("is the active path's own question", async () => {
    const { engine } = await started();
    expect(engine.snapshot()?.confirmCancel).toBe(QUESTION);
    await engine.startSubPath(address);
    expect(engine.snapshot()?.confirmCancel).toBeUndefined();
    await engine.cancel();
    expect(engine.snapshot()?.confirmCancel).toBe(QUESTION);
    await engine.startSubPath(askedAddress);
    expect(engine.snapshot()?.confirmCancel).toBe(SUB_QUESTION);
  });

  it("comes from the definition given to a restore", async () => {
    const { engine } = await started();
    const restored = PathEngine.fromState(engine.exportState()!, {
      application: { ...application, confirmCancel: "Verwerfen?" },
    });
    expect(restored.snapshot()?.confirmCancel).toBe("Verwerfen?");
  });

  it("does not make engine.cancel() ask", async () => {
    const { engine } = await started();
    await engine.cancel();
    expect(engine.snapshot()).toBeNull();
  });
});

describe("confirmThenCancel", () => {
  let error: ReturnType<typeof vi.spyOn>;
  beforeEach(() => void (error = vi.spyOn(console, "error").mockImplementation(() => {})));
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("asks the path's question about its snapshot, and cancels on yes", async () => {
    const { engine } = await started();
    await engine.setData("name", "Ada");
    const { asked, confirm } = dialog();
    const done = confirmThenCancel(engine, confirm);
    expect(asked).toHaveLength(1);
    expect(asked[0].message).toBe(QUESTION);
    expect(asked[0].snapshot).toMatchObject({
      pathId: "application",
      data: { name: "Ada" },
      runId: runOf(engine),
    });
    expect(engine.snapshot()?.stepId).toBe("details");
    asked[0].answer(true);
    await done;
    expect(engine.snapshot()).toBeNull();
    expect(error).not.toHaveBeenCalled();
  });

  it("cancels at once, without asking, when the path has no question", async () => {
    const { engine } = await started(address);
    const confirm = vi.fn(() => false);
    await confirmThenCancel(engine, confirm);
    expect(confirm).not.toHaveBeenCalled();
    expect(engine.snapshot()).toBeNull();
  });

  it("still asks when the question is an empty string", async () => {
    const { engine } = await started({ ...application, confirmCancel: "" });
    const confirm = vi.fn(() => false);
    await confirmThenCancel(engine, confirm);
    expect(confirm).toHaveBeenCalledTimes(1);
    expect(engine.snapshot()).not.toBeNull();
  });

  it.each([false, undefined, null, 1, "yes", {}])("does not cancel when the answer is %o", async (answer) => {
    const { engine, cancel } = await started();
    await confirmThenCancel(engine, () => answer as boolean);
    await confirmThenCancel(engine, async () => answer as boolean);
    expect(cancel).not.toHaveBeenCalled();
    expect(engine.snapshot()?.stepId).toBe("details");
  });

  it.each([
    [
      "throws",
      () => {
        throw new Error("no dialog");
      },
    ],
    ["rejects", () => Promise.reject(new Error("no dialog"))],
  ] as [string, () => boolean | Promise<boolean>][])(
    "does not cancel when confirm %s, logs it, and can ask again",
    async (_, broken) => {
      const { engine, cancel } = await started();
      await confirmThenCancel(engine, broken);
      expect(cancel).not.toHaveBeenCalled();
      expect(error).toHaveBeenCalledTimes(1);
      expect(error.mock.calls[0]).toContainEqual(expect.objectContaining({ message: "no dialog" }));
      await confirmThenCancel(engine, () => true);
      expect(engine.snapshot()).toBeNull();
    }
  );

  it("does nothing with no active path, after completion, or while a navigation is in flight", async () => {
    const confirm = vi.fn(() => true);
    await confirmThenCancel(new PathEngine(), confirm);

    const { engine: finished } = await started({ ...application, steps: [{ id: "only" }] });
    await finished.next();
    await confirmThenCancel(finished, confirm);
    expect(finished.snapshot()?.status).toBe("completed");

    const guard = deferred<boolean>();
    const { engine: busy } = await started({
      ...application,
      steps: [{ id: "a", canMoveNext: () => guard.promise }, { id: "b" }],
    });
    const moving = busy.next();
    await confirmThenCancel(busy, confirm);
    guard.resolve(true);
    await moving;
    expect(busy.snapshot()?.stepId).toBe("b");
    expect(confirm).not.toHaveBeenCalled();
  });

  it("asks once per run while its question is open, and again once it is answered", async () => {
    const { engine, cancel } = await started();
    const { asked, confirm } = dialog();
    const first = confirmThenCancel(engine, confirm);
    const second = confirmThenCancel(engine, confirm);
    expect(asked).toHaveLength(1);
    asked[0].answer(false);
    await Promise.all([first, second]);
    const third = confirmThenCancel(engine, confirm);
    expect(asked).toHaveLength(2);
    asked[1].answer(true);
    await third;
    expect(cancel).toHaveBeenCalledTimes(1);
  });

  it("asks separately about a different run, and applies each answer to its own", async () => {
    const { engine } = await started();
    const { asked, confirm } = dialog();
    const aboutParent = confirmThenCancel(engine, confirm);
    await engine.startSubPath(askedAddress);
    const aboutSub = confirmThenCancel(engine, confirm);
    expect(asked.map((a) => a.message)).toEqual([QUESTION, SUB_QUESTION]);
    asked[1].answer(true);
    await aboutSub;
    expect(engine.snapshot()?.pathId).toBe("application");
    asked[0].answer(true);
    await aboutParent;
    expect(engine.snapshot()).toBeNull();
  });

  describe("a yes that arrives late", () => {
    /** Asks, does something else, then says yes. */
    async function yesAfter(between: (engine: PathEngine) => Promise<unknown>, path = application) {
      const { engine } = await started(path);
      const { asked, confirm } = dialog();
      const done = confirmThenCancel(engine, confirm);
      await between(engine);
      const cancel = vi.spyOn(engine, "cancel").mockClear();
      asked[0].answer(true);
      await done;
      return { engine, cancel };
    }

    it("still cancels after an edit or a move to another step", async () => {
      const { engine } = await yesAfter(async (e) => {
        await e.setData("name", "Ada");
        await e.next();
      });
      expect(engine.snapshot()).toBeNull();
    });

    it("still cancels after a sub-path has opened and closed", async () => {
      const { engine } = await yesAfter(async (e) => {
        await e.startSubPath(address);
        await e.cancel();
      });
      expect(engine.snapshot()).toBeNull();
    });

    it("is ignored after a restart of the same path", async () => {
      const { engine, cancel } = await yesAfter((e) => e.restart());
      expect(cancel).not.toHaveBeenCalled();
      expect(engine.snapshot()?.pathId).toBe("application");
    });

    it("is ignored after another path has started", async () => {
      const { engine } = await yesAfter((e) => e.start({ id: "other", steps: [{ id: "x" }] }));
      expect(engine.snapshot()?.pathId).toBe("other");
    });

    it("is ignored while a sub-path is open over the run, and not saved for later", async () => {
      const { engine } = await yesAfter((e) => e.startSubPath(address));
      expect(engine.snapshot()?.pathId).toBe("address");
      await engine.cancel();
      expect(engine.snapshot()?.pathId).toBe("application");
    });

    it("does not cancel the parent, or a second opening, of the sub-path it was about", async () => {
      const { engine } = await started();
      const { asked, confirm } = dialog();
      await engine.startSubPath(askedAddress);
      const first = confirmThenCancel(engine, confirm);
      await engine.next();
      await engine.next(); // the address completes
      asked[0].answer(true);
      await first;
      expect(engine.snapshot()?.pathId).toBe("application");

      await engine.startSubPath(askedAddress);
      const second = confirmThenCancel(engine, confirm);
      await engine.cancel();
      await engine.startSubPath(askedAddress);
      asked[1].answer(true);
      await second;
      expect(engine.snapshot()?.pathId).toBe("address");
    });

    it("is ignored after the run has completed or been cancelled", async () => {
      const completed = await yesAfter((e) => e.next(), { ...application, steps: [{ id: "only" }] });
      expect(completed.engine.snapshot()?.status).toBe("completed");
      const cancelled = await yesAfter((e) => e.cancel());
      expect(cancelled.cancel).not.toHaveBeenCalled();
      expect(cancelled.engine.snapshot()).toBeNull();
    });

    it("does not cancel while a navigation is in flight", async () => {
      const guard = deferred<boolean>();
      let moving!: Promise<void>;
      const { engine } = await yesAfter(async (e) => void (moving = e.next()), {
        ...application,
        steps: [{ id: "a", canMoveNext: () => guard.promise }, { id: "b" }],
      });
      guard.resolve(true);
      await moving;
      expect(engine.snapshot()?.stepId).toBe("b");
    });
  });

  it("asks about two engines independently", async () => {
    const [a, b] = [await started(), await started()];
    const { asked, confirm } = dialog();
    const [first, second] = [confirmThenCancel(a.engine, confirm), confirmThenCancel(b.engine, confirm)];
    expect(asked).toHaveLength(2);
    asked[1].answer(true);
    asked[0].answer(false);
    await Promise.all([first, second]);
    expect(a.engine.snapshot()?.pathId).toBe("application");
    expect(b.engine.snapshot()).toBeNull();
  });
});
