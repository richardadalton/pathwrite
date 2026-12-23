import { beforeEach, describe, expect, it } from "vitest";
import { captureExpectedConsole } from "#test-utils/console";
import { PathEngine } from "@daltonr/pathwrite-core";
import type { PathDefinition, PathEvent } from "@daltonr/pathwrite-core";

/**
 * A `shouldSkip` that fails while a path is starting is a failed navigation
 * like any other: the snapshot carries the error, `retry()` runs the start
 * again, and the promise resolves. `start()` already behaves this way when the
 * first step's `onEnter` fails.
 */

beforeEach(() => {
  captureExpectedConsole(["has an async shouldSkip"]);
});

/** A `shouldSkip` for each step, over a server that can be down. */
function setup(skips: { offer?: boolean; policy?: boolean } = {}) {
  const server = { up: false };
  const calls: string[] = [];
  const path: PathDefinition = {
    id: "claim",
    steps: [
      {
        id: "offer",
        shouldSkip: ({ data }) => {
          calls.push("offer?");
          return (data.noOffer as boolean | undefined) ?? skips.offer ?? true;
        },
        onEnter: () => void calls.push("enter offer"),
      },
      {
        id: "policy",
        shouldSkip: async () => {
          calls.push("policy?");
          if (!server.up) throw new Error("server down");
          return skips.policy ?? false;
        },
        onEnter: () => {
          calls.push("enter policy");
          return { loaded: true };
        },
      },
      { id: "details", onEnter: () => void calls.push("enter details") },
    ],
  };
  const engine = new PathEngine();
  const events: PathEvent[] = [];
  engine.subscribe((e) => events.push(e));
  return { engine, path, server, calls, events };
}

describe("start() when a shouldSkip fails", () => {
  it("resolves, with the error in the snapshot", async () => {
    const { engine, path, calls } = setup();

    await expect(engine.start(path)).resolves.toBeUndefined();

    expect(engine.snapshot()).toMatchObject({
      stepId: "policy",
      status: "error",
      pending: null,
      error: { message: "server down", action: "start", phase: "entering", retryCount: 0 },
    });
    expect(calls).not.toContain("enter policy");
  });

  it("reports it the same way when shouldSkip throws synchronously", async () => {
    const engine = new PathEngine();
    await engine.start({
      id: "p",
      steps: [
        {
          id: "a",
          shouldSkip: () => {
            throw new Error("boom");
          },
        },
        { id: "b" },
      ],
    });
    expect(engine.snapshot()).toMatchObject({ stepId: "a", status: "error", error: { message: "boom" } });
  });

  it("announces the failure once, with the error on the event", async () => {
    const { engine, path, events } = setup();
    await engine.start(path);
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({
      type: "stateChanged",
      cause: "start",
      snapshot: { status: "error", error: { message: "server down" } },
    });
  });

  it("retry() finds the first step and enters it", async () => {
    const { engine, path, server, calls } = setup();
    await engine.start(path);
    server.up = true;
    await engine.retry();

    expect(engine.snapshot()).toMatchObject({
      stepId: "policy",
      status: "idle",
      error: null,
      data: { loaded: true },
    });
    expect(calls.filter((c) => c === "enter policy")).toHaveLength(1);
  });

  it("retry() moves on when the step turns out to be skipped", async () => {
    const { engine, path, server, calls } = setup({ policy: true });
    await engine.start(path);
    server.up = true;
    await engine.retry();

    expect(engine.snapshot()).toMatchObject({
      stepId: "details",
      status: "idle",
      stepIndex: 0,
      stepCount: 1,
    });
    expect(calls).not.toContain("enter policy");
  });

  it("retry() asks every step again, so data changed since the failure counts", async () => {
    const { engine, path, server, calls } = setup();
    await engine.start(path);
    await engine.setData("noOffer", false);
    server.up = true;
    await engine.retry();

    expect(engine.snapshot()).toMatchObject({ stepId: "offer", status: "idle", stepIndex: 0, stepCount: 3 });
    expect(calls.at(-1)).toBe("enter offer");
  });

  it("retry() completes the path when every step is skipped", async () => {
    let up = false;
    let completed = 0;
    const engine = new PathEngine();
    await engine.start({
      id: "p",
      onComplete: () => void completed++,
      steps: [
        {
          id: "a",
          shouldSkip: () => {
            if (!up) throw new Error("server down");
            return true;
          },
        },
      ],
    });
    up = true;
    await engine.retry();
    expect(engine.snapshot()?.status).toBe("completed");
    expect(completed).toBe(1);
  });

  it("counts repeated failures", async () => {
    const { engine, path } = setup();
    await engine.start(path);
    await engine.retry();
    await engine.retry();
    expect(engine.snapshot()).toMatchObject({
      stepId: "policy",
      status: "error",
      error: { action: "start", phase: "entering", retryCount: 2 },
    });
  });

  it("restart() behaves the same, and replaces the path that was showing", async () => {
    const { engine, path, server } = setup();
    server.up = true;
    await engine.start(path);
    await engine.next();
    server.up = false;

    await expect(engine.restart()).resolves.toBeUndefined();
    expect(engine.snapshot()).toMatchObject({ stepId: "policy", status: "error", nestingLevel: 0 });

    server.up = true;
    await engine.retry();
    expect(engine.snapshot()).toMatchObject({ stepId: "policy", status: "idle" });
  });

  it("settled() resolves after the failure", async () => {
    const { engine, path } = setup();
    void engine.start(path).catch(() => {});
    await engine.settled();
    expect(engine.snapshot()?.status).toBe("error");
  });

  it("stays silent when a later start() has replaced it", async () => {
    let fail!: (e: Error) => void;
    const engine = new PathEngine();
    const first = engine.start({
      id: "old",
      steps: [{ id: "a", shouldSkip: () => new Promise<boolean>((_, reject) => (fail = reject)) }],
    });
    await engine.start({ id: "new", steps: [{ id: "b" }] });
    fail(new Error("too late"));
    await first;
    expect(engine.snapshot()).toMatchObject({ pathId: "new", stepId: "b", status: "idle", error: null });
  });
});
