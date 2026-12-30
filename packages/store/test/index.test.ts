import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { HttpStore, LocalStorageStore, NewerStateError, persistence, restoreOrStart } from "../src/index";
import type { HttpStoreOptions } from "../src/index";
import type {
  PathStore,
  SerializedPathState,
  PathDefinition,
  StateChangeCause,
} from "@daltonr/pathwrite-core";
import { PathEngine } from "@daltonr/pathwrite-core";

// ---------------------------------------------------------------------------
// Shared fixtures
// ---------------------------------------------------------------------------

const mockState: SerializedPathState = {
  version: 2,
  pathId: "test-path",
  currentStepId: "step2",
  earlierStepIds: ["step1"],
  data: { name: "Alice", email: "alice@example.com" },
  visitedStepIds: ["step1", "step2"],
  pathStack: [],
  _status: "idle",
};

const simplePath: PathDefinition = {
  id: "simple",
  steps: [{ id: "step1" }, { id: "step2" }, { id: "step3" }],
};

const pathDefinitions = { simple: simplePath };

function makeOkFetch(body: unknown = null) {
  return vi.fn(() =>
    Promise.resolve({
      ok: true,
      status: 200,
      json: () => Promise.resolve(body),
    } as Response)
  );
}

function make404Fetch() {
  return vi.fn(() => Promise.resolve({ ok: false, status: 404 } as Response));
}

// ---------------------------------------------------------------------------
// HttpStore
// ---------------------------------------------------------------------------

describe("HttpStore", () => {
  /** The store hands fetch a Headers object; read it back as a plain record for assertions. */
  function headersOf(mockFetch: { mock: { calls: unknown[][] } }, callIndex = 0): Record<string, string> {
    const init = mockFetch.mock.calls[callIndex][1] as RequestInit;
    const out: Record<string, string> = {};
    new Headers(init.headers).forEach((v, k) => {
      out[k] = v;
    });
    return out;
  }

  it("saves state via PUT request", async () => {
    const mockFetch = makeOkFetch();
    const store = new HttpStore({ baseUrl: "/api", fetch: mockFetch as any });
    await store.save("user:123", mockState);
    expect(mockFetch).toHaveBeenCalledWith(
      "/api/state/user%3A123",
      expect.objectContaining({
        method: "PUT",
        body: JSON.stringify(mockState),
      })
    );
    expect(headersOf(mockFetch)).toEqual({ "content-type": "application/json" });
  });

  it("loads state via GET request", async () => {
    const mockFetch = makeOkFetch(mockState);
    const store = new HttpStore({ baseUrl: "/api", fetch: mockFetch as any });
    const loaded = await store.load("user:123");
    expect(mockFetch).toHaveBeenCalledWith(
      "/api/state/user%3A123",
      expect.objectContaining({ method: "GET" })
    );
    expect(headersOf(mockFetch)).toEqual({ "content-type": "application/json" });
    expect(loaded).toEqual(mockState);
  });

  it("returns null when GET returns 404", async () => {
    const store = new HttpStore({ baseUrl: "/api", fetch: make404Fetch() as any });
    expect(await store.load("user:999")).toBeNull();
  });

  it("deletes state via DELETE request", async () => {
    const mockFetch = makeOkFetch();
    const store = new HttpStore({ baseUrl: "/api", fetch: mockFetch as any });
    await store.delete("user:123");
    expect(mockFetch).toHaveBeenCalledWith(
      "/api/state/user%3A123",
      expect.objectContaining({ method: "DELETE" })
    );
    expect(headersOf(mockFetch)).toEqual({});
  });

  it("includes custom headers in requests", async () => {
    const mockFetch = makeOkFetch();
    const store = new HttpStore({
      baseUrl: "/api",
      headers: { Authorization: "Bearer token123" },
      fetch: mockFetch as any,
    });
    await store.save("user:123", mockState);
    expect(headersOf(mockFetch)).toMatchObject({ authorization: "Bearer token123" });
  });

  it("calls async header function", async () => {
    const getHeaders = vi.fn(async () => ({ Authorization: "Bearer fresh-token" }));
    const mockFetch = makeOkFetch();
    const store = new HttpStore({ baseUrl: "/api", headers: getHeaders, fetch: mockFetch as any });
    await store.save("user:123", mockState);
    expect(getHeaders).toHaveBeenCalled();
    expect(headersOf(mockFetch)).toMatchObject({ authorization: "Bearer fresh-token" });
  });

  it("uses custom URL builders", async () => {
    const mockFetch = makeOkFetch();
    const store = new HttpStore({
      baseUrl: "/api",
      saveUrl: (key) => `/v2/wizard/${key}/state`,
      fetch: mockFetch as any,
    });
    await store.save("user:123", mockState);
    expect(mockFetch).toHaveBeenCalledWith("/v2/wizard/user:123/state", expect.any(Object));
  });

  it("calls onError when save fails", async () => {
    const mockFetch = vi.fn(() =>
      Promise.resolve({ ok: false, status: 500, statusText: "Internal Server Error" } as Response)
    );
    const onError = vi.fn();
    const store = new HttpStore({ baseUrl: "/api", fetch: mockFetch as any, onError });
    await expect(store.save("user:123", mockState)).rejects.toThrow("HTTP 500");
    expect(onError).toHaveBeenCalledWith(expect.any(Error), "save", "user:123");
  });

  it("strips trailing slash from baseUrl", async () => {
    const mockFetch = makeOkFetch();
    const store = new HttpStore({ baseUrl: "/api/wizard/", fetch: mockFetch as any });
    await store.save("key", mockState);
    expect(mockFetch).toHaveBeenCalledWith("/api/wizard/state/key", expect.any(Object));
  });

  it("URL-encodes keys with special characters", async () => {
    const mockFetch = makeOkFetch();
    const store = new HttpStore({ baseUrl: "/api", fetch: mockFetch as any });
    await store.save("doc:123/user:456", mockState);
    expect(mockFetch).toHaveBeenCalledWith("/api/state/doc%3A123%2Fuser%3A456", expect.any(Object));
  });
});

// ---------------------------------------------------------------------------
// persistence observer
// ---------------------------------------------------------------------------

describe("persistence", () => {
  let mockFetch: ReturnType<typeof vi.fn>;
  let store: HttpStore;

  beforeEach(() => {
    mockFetch = makeOkFetch();
    store = new HttpStore({ baseUrl: "/api", fetch: mockFetch as any });
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  function fakeEngine(state: SerializedPathState = mockState) {
    return { exportState: () => state } as unknown as PathEngine;
  }

  function stateChanged(cause: StateChangeCause, busy = false) {
    return {
      type: "stateChanged" as const,
      cause,
      // A navigation in flight is described by pending; status stays settled.
      snapshot: { status: "idle", pending: busy ? { action: cause, phase: "validating" } : null } as any,
    };
  }

  const resumed = {
    type: "resumed" as const,
    resumedPathId: "parent",
    fromSubPathId: "sub",
    snapshot: { status: "idle", pending: null } as any,
  };

  const completed = { type: "completed" as const, pathId: "simple", data: {} };

  it("saves on settled next stateChanged (onNext)", async () => {
    const obs = persistence({ store, key: "w" });
    obs(stateChanged("next"), fakeEngine());
    await vi.runAllTimersAsync();
    expect(mockFetch.mock.calls.filter((c) => c[1]?.method === "PUT")).toHaveLength(1);
  });

  it("does NOT save on mid-navigation stateChanged (busy status)", async () => {
    const obs = persistence({ store, key: "w" });
    obs(stateChanged("next", true), fakeEngine());
    await vi.runAllTimersAsync();
    expect(mockFetch.mock.calls.filter((c) => c[1]?.method === "PUT")).toHaveLength(0);
  });

  it("does NOT save on setData stateChanged (onNext)", async () => {
    const obs = persistence({ store, key: "w" });
    obs(stateChanged("setData"), fakeEngine());
    await vi.runAllTimersAsync();
    expect(mockFetch.mock.calls.filter((c) => c[1]?.method === "PUT")).toHaveLength(0);
  });

  it("saves on settled stateChanged (onEveryChange)", async () => {
    const obs = persistence({ store, key: "w", strategy: "onEveryChange" });
    obs(stateChanged("setData"), fakeEngine());
    await vi.runAllTimersAsync();
    expect(mockFetch.mock.calls.filter((c) => c[1]?.method === "PUT")).toHaveLength(1);
  });

  it("does NOT save on mid-navigation stateChanged (onEveryChange)", async () => {
    const obs = persistence({ store, key: "w", strategy: "onEveryChange" });
    obs(stateChanged("next", true), fakeEngine());
    await vi.runAllTimersAsync();
    expect(mockFetch.mock.calls.filter((c) => c[1]?.method === "PUT")).toHaveLength(0);
  });

  it("saves a finished sub-path once, and leaves flush() nothing to write", async () => {
    for (const strategy of ["onNext", "onEveryChange", "onSubPathComplete"] as const) {
      const saved: SerializedPathState[] = [];
      const obs = persistence({
        store: {
          save: async (_key, state) => void saved.push(state),
          load: async () => null,
          delete: async () => {},
        },
        key: "w",
        strategy,
      });
      const engine = new PathEngine({ observers: [obs] });
      await engine.start({ id: "parent", steps: [{ id: "a" }] }, {});
      await engine.startSubPath({ id: "child", steps: [{ id: "c" }] }, {});
      await vi.runAllTimersAsync();
      saved.length = 0;

      await engine.next(); // finishes the sub-path
      await vi.runAllTimersAsync();
      await obs.flush();
      expect(
        saved.map((state) => [state.pathId, state.pathStack.length]),
        strategy
      ).toEqual([["parent", 0]]);
    }
  });

  it("never auto-saves with manual strategy", async () => {
    const obs = persistence({ store, key: "w", strategy: "manual" });
    obs(stateChanged("next"), fakeEngine());
    obs(stateChanged("setData"), fakeEngine());
    obs(resumed, fakeEngine());
    await vi.runAllTimersAsync();
    expect(mockFetch.mock.calls.filter((c) => c[1]?.method === "PUT")).toHaveLength(0);
  });

  it("saves on resumed event (onSubPathComplete)", async () => {
    const obs = persistence({ store, key: "w", strategy: "onSubPathComplete" });
    obs(resumed, fakeEngine());
    await vi.runAllTimersAsync();
    expect(mockFetch.mock.calls.filter((c) => c[1]?.method === "PUT")).toHaveLength(1);
  });

  it("saves on completed event (onComplete)", async () => {
    const obs = persistence({ store, key: "w", strategy: "onComplete" });
    obs(completed, fakeEngine());
    await vi.runAllTimersAsync();
    expect(mockFetch.mock.calls.filter((c) => c[1]?.method === "PUT")).toHaveLength(1);
  });

  it("does NOT delete on completion with onComplete strategy", async () => {
    const obs = persistence({ store, key: "w", strategy: "onComplete" });
    obs(completed, fakeEngine());
    await vi.runAllTimersAsync();
    expect(mockFetch.mock.calls.filter((c) => c[1]?.method === "DELETE")).toHaveLength(0);
  });

  it("deletes saved state when path completes (non-onComplete strategies)", async () => {
    const obs = persistence({ store, key: "w", strategy: "onNext" });
    obs(completed, fakeEngine());
    await vi.runAllTimersAsync();
    expect(mockFetch.mock.calls.filter((c) => c[1]?.method === "DELETE")).toHaveLength(1);
  });

  it("debounces rapid saves", async () => {
    const obs = persistence({ store, key: "w", strategy: "onEveryChange", debounceMs: 500 });
    obs(stateChanged("setData"), fakeEngine());
    obs(stateChanged("setData"), fakeEngine());
    obs(stateChanged("setData"), fakeEngine());
    await vi.advanceTimersByTimeAsync(400);
    expect(mockFetch.mock.calls.filter((c) => c[1]?.method === "PUT")).toHaveLength(0);
    await vi.advanceTimersByTimeAsync(200);
    expect(mockFetch.mock.calls.filter((c) => c[1]?.method === "PUT")).toHaveLength(1);
  });

  it("calls onSaveSuccess after a successful save", async () => {
    const onSaveSuccess = vi.fn();
    const obs = persistence({ store, key: "w", onSaveSuccess });
    obs(stateChanged("next"), fakeEngine());
    await vi.runAllTimersAsync();
    expect(onSaveSuccess).toHaveBeenCalled();
  });

  it("calls onSaveError when save fails", async () => {
    const failStore = new HttpStore({
      baseUrl: "/api",
      fetch: vi.fn(() =>
        Promise.resolve({ ok: false, status: 500, statusText: "Server Error" } as Response)
      ) as any,
    });
    const onSaveError = vi.fn();
    const obs = persistence({ store: failStore, key: "w", onSaveError });
    obs(stateChanged("next"), fakeEngine());
    await vi.runAllTimersAsync();
    expect(onSaveError).toHaveBeenCalledWith(expect.any(Error));
  });
});

// ---------------------------------------------------------------------------
// restoreOrStart
// ---------------------------------------------------------------------------

describe("restoreOrStart", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  it("starts fresh when no saved state exists", async () => {
    const store = new HttpStore({ baseUrl: "/api", fetch: make404Fetch() as any });
    const { engine, restored } = await restoreOrStart({ store, key: "test-wizard", path: simplePath });
    expect(restored).toBe(false);
    expect(engine.snapshot()?.stepId).toBe("step1");
  });

  it("marks the engine as persisted on a fresh start", async () => {
    const store = new HttpStore({ baseUrl: "/api", fetch: make404Fetch() as any });
    const { engine } = await restoreOrStart({ store, key: "test-wizard", path: simplePath });
    expect(engine.snapshot()?.hasPersistence).toBe(true);
  });

  it("marks the engine as persisted on a restore", async () => {
    const savedState: SerializedPathState = {
      version: 2,
      pathId: "simple",
      currentStepId: "step1",
      earlierStepIds: [],
      data: {},
      visitedStepIds: ["step1"],
      pathStack: [],
      _status: "idle",
    };
    const store = new HttpStore({
      baseUrl: "/api",
      fetch: vi.fn(() =>
        Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve(savedState) } as Response)
      ) as any,
    });
    const { engine } = await restoreOrStart({ store, key: "test-wizard", path: simplePath, pathDefinitions });
    expect(engine.snapshot()?.hasPersistence).toBe(true);
  });

  it("restores from saved state when it exists", async () => {
    const savedState: SerializedPathState = {
      version: 2,
      pathId: "simple",
      currentStepId: "step2",
      earlierStepIds: ["step1"],
      data: { name: "Restored" },
      visitedStepIds: ["step1", "step2"],
      pathStack: [],
      _status: "idle",
    };
    const store = new HttpStore({
      baseUrl: "/api",
      fetch: vi.fn(() =>
        Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve(savedState) } as Response)
      ) as any,
    });
    const { engine, restored } = await restoreOrStart({
      store,
      key: "test-wizard",
      path: simplePath,
      pathDefinitions,
    });
    expect(restored).toBe(true);
    expect(engine.snapshot()?.stepId).toBe("step2");
    expect(engine.snapshot()?.data.name).toBe("Restored");
  });

  it("auto-saves on navigation after a fresh start", async () => {
    let callCount = 0;
    const mockFetch = vi.fn(() => {
      callCount++;
      if (callCount === 1) return Promise.resolve({ ok: false, status: 404 } as Response);
      return Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve(null) } as Response);
    });
    const store = new HttpStore({ baseUrl: "/api", fetch: mockFetch as any });
    const { engine } = await restoreOrStart({
      store,
      key: "test-wizard",
      path: simplePath,
      observers: [persistence({ store, key: "test-wizard", strategy: "onNext" })],
    });
    mockFetch.mockClear();
    await engine.next();
    await vi.runAllTimersAsync();
    expect(mockFetch.mock.calls.filter((c: any) => c[1]?.method === "PUT")).toHaveLength(1);
  });

  it("defaults pathDefinitions to { [path.id]: path }", async () => {
    const savedState: SerializedPathState = {
      version: 2,
      pathId: "simple",
      currentStepId: "step2",
      earlierStepIds: ["step1"],
      data: {},
      visitedStepIds: ["step1", "step2"],
      pathStack: [],
      _status: "idle",
    };
    const store = new HttpStore({
      baseUrl: "/api",
      fetch: vi.fn(() =>
        Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve(savedState) } as Response)
      ) as any,
    });
    const { engine, restored } = await restoreOrStart({ store, key: "test-wizard", path: simplePath });
    expect(restored).toBe(true);
    expect(engine.snapshot()?.stepId).toBe("step2");
  });
});

// ---------------------------------------------------------------------------
// persistence — driven by a real engine and a slow store (review finding S1)
// ---------------------------------------------------------------------------

/** In-memory PathStore whose save() only completes when the test releases it. */
class SlowStore {
  public saved: SerializedPathState[] = [];
  private releases: Array<() => void> = [];
  public failNext = false;

  save(_key: string, state: SerializedPathState): Promise<void> {
    return new Promise<void>((resolve, reject) => {
      this.releases.push(() => {
        if (this.failNext) {
          this.failNext = false;
          reject(new Error("save failed"));
          return;
        }
        this.saved.push(JSON.parse(JSON.stringify(state)));
        resolve();
      });
    });
  }
  load(): Promise<SerializedPathState | null> {
    return Promise.resolve(null);
  }
  delete(): Promise<void> {
    return Promise.resolve();
  }

  /** Number of saves currently waiting on the "network". */
  get inFlight(): number {
    return this.releases.length;
  }
  /** Complete the oldest in-flight save. */
  release(): void {
    this.releases.shift()?.();
  }
}

const flush = () => new Promise((r) => setTimeout(r, 0));

// Generated too: P2 and P3 in persistence.properties.test.ts. Keep both: the
// examples say what happens; the properties say it holds everywhere.
describe("persistence — no change is lost behind a slow save", () => {
  const threeSteps: PathDefinition = { id: "p", steps: [{ id: "s1" }, { id: "s2" }, { id: "s3" }] };

  it("a change that arrives while a save is in flight is saved afterwards, not dropped", async () => {
    const store = new SlowStore();
    const engine = new PathEngine({ observers: [persistence({ store, key: "k", strategy: "onNext" })] });
    await engine.start(threeSteps);

    await engine.next(); // → s2: save #1 starts and hangs
    expect(store.inFlight).toBe(1);
    await engine.next(); // → s3 while save #1 is still in flight
    expect(engine.snapshot()?.stepIndex).toBe(2);

    store.release(); // save #1 lands (state at s2)
    await flush();
    expect(store.inFlight).toBe(1); // a follow-up save for the newer state must be in flight
    store.release();
    await flush();

    expect(store.saved.map((s) => s.currentStepId)).toEqual(["s2", "s3"]);
    expect(store.saved.at(-1)?.currentStepId).toBe(engine.exportState()?.currentStepId);
  });

  it("several changes during one in-flight save collapse into a single follow-up save of the latest state", async () => {
    const store = new SlowStore();
    const engine = new PathEngine({
      observers: [persistence({ store, key: "k", strategy: "onEveryChange" })],
    });
    await engine.start(threeSteps);
    // start() itself triggered a save under onEveryChange
    expect(store.inFlight).toBe(1);

    await engine.setData("a", 1);
    await engine.setData("b", 2);
    await engine.setData("c", 3);
    expect(store.inFlight).toBe(1); // still only the first save on the wire

    store.release();
    await flush();
    expect(store.inFlight).toBe(1); // exactly one follow-up
    store.release();
    await flush();

    expect(store.saved).toHaveLength(2);
    expect(store.saved[1].data).toEqual({ a: 1, b: 2, c: 3 });
  });

  it("a change that arrives while a save is failing is still saved afterwards", async () => {
    const store = new SlowStore();
    const errors: Error[] = [];
    const engine = new PathEngine({
      observers: [persistence({ store, key: "k", strategy: "onNext", onSaveError: (e) => errors.push(e) })],
    });
    await engine.start(threeSteps);

    await engine.next();
    await engine.next();
    store.failNext = true;
    store.release(); // save #1 fails
    await flush();
    expect(errors).toHaveLength(1);
    expect(store.inFlight).toBe(1); // follow-up still attempted
    store.release();
    await flush();

    expect(store.saved.map((s) => s.currentStepId)).toEqual(["s3"]);
  });
});

// ---------------------------------------------------------------------------
// onComplete strategy record and restoreOrStart (review finding S2)
// ---------------------------------------------------------------------------

/** In-memory PathStore that keeps the last saved record. */
class MemoryStore {
  public records = new Map<string, SerializedPathState>();
  public deletes = 0;
  save(key: string, state: SerializedPathState): Promise<void> {
    this.records.set(key, JSON.parse(JSON.stringify(state)));
    return Promise.resolve();
  }
  load(key: string): Promise<SerializedPathState | null> {
    return Promise.resolve(this.records.get(key) ?? null);
  }
  delete(key: string): Promise<void> {
    this.deletes++;
    this.records.delete(key);
    return Promise.resolve();
  }
}

// Generated too: P1 and P4 in persistence.properties.test.ts. Keep both: the
// examples say what happens; the properties say it holds everywhere.
describe("persistence onComplete — the audit record never resumes a finished path", () => {
  const twoSteps: PathDefinition = { id: "audit", steps: [{ id: "a" }, { id: "b" }] };

  it("writes a valid, recognisably final record (stayOnFinal)", async () => {
    const store = new MemoryStore();
    const engine = new PathEngine({ observers: [persistence({ store, key: "k", strategy: "onComplete" })] });
    await engine.start(twoSteps, { name: "" });
    await engine.setData("name", "Ada");
    await engine.next();
    await engine.next();
    await flush();

    const rec = store.records.get("k")!;
    expect(rec).toBeDefined();
    expect(rec.data).toEqual({ name: "Ada" });
    expect(rec._status).toBe("completed");
    expect(rec.currentStepId).toBe("b");
    expect(store.deletes).toBe(0); // audit record is left in place
  });

  it("writes the final data even when the path dismisses on completion", async () => {
    const store = new MemoryStore();
    const engine = new PathEngine({ observers: [persistence({ store, key: "k", strategy: "onComplete" })] });
    await engine.start({ ...twoSteps, completionBehaviour: "dismiss" }, { name: "" });
    await engine.setData("name", "Ada");
    await engine.next();
    await engine.next();
    await flush();

    const rec = store.records.get("k")!;
    expect(rec.data).toEqual({ name: "Ada" });
    expect(rec._status).toBe("completed");
  });

  it("restoreOrStart starts fresh (not on step 1 with the final data) when it finds the record", async () => {
    const store = new MemoryStore();
    const engine = new PathEngine({ observers: [persistence({ store, key: "k", strategy: "onComplete" })] });
    await engine.start(twoSteps, { name: "" });
    await engine.setData("name", "Ada");
    await engine.next();
    await engine.next();
    await flush();

    const { engine: next, restored } = await restoreOrStart({
      store,
      key: "k",
      path: twoSteps,
      initialData: { name: "" },
    });
    expect(restored).toBe(false);
    const s = next.snapshot()!;
    expect(s.status).toBe("idle");
    expect(s.stepId).toBe("a");
    expect(s.data).toEqual({ name: "" });
  });

  // The strategy is for an audit record, not for resumption, so flush() writes
  // nothing mid-path: it only waits for queued writes. It used to save the
  // current step as "idle", a record the next session resumes. That record
  // raced the audit record (a flush() on the wire at completion landed over
  // it), and it outlived an audit write that failed; either way the next
  // session resumed the final step, and Next ran onComplete again.
  it("flush() before completion writes nothing; the audit record is the only write", async () => {
    let completions = 0;
    const store = new SlowStore();
    const obs = persistence({ store, key: "k", strategy: "onComplete" });
    const engine = new PathEngine({ observers: [obs] });
    await engine.start({
      ...twoSteps,
      onComplete: () => {
        completions++;
      },
    });
    await engine.next();
    const flushed = obs.flush(); // a visibilitychange handler, an unmount
    await flush(); // the queue starts its operations a tick later
    expect(store.inFlight, "flush() started a save mid-path").toBe(0);
    await flushed;
    await engine.next(); // completes
    expect(completions).toBe(1);
    while (store.inFlight) {
      store.release();
      await flush();
    }
    expect(store.saved.map((s) => s._status)).toEqual(["completed"]);

    // And once the path is finished, flush() has nothing more to write.
    await obs.flush();
    expect(store.saved).toHaveLength(1);
  });

  it("flush() waits for the audit record to land", async () => {
    const store = new SlowStore();
    const obs = persistence({ store, key: "k", strategy: "onComplete" });
    const engine = new PathEngine({ observers: [obs] });
    await engine.start(twoSteps);
    await engine.next();
    await engine.next(); // completes; the audit record is on the wire
    let landed = false;
    const flushed = obs.flush().then(() => (landed = true));
    await flush();
    expect(landed, "flush() resolved before the audit record landed").toBe(false);
    store.release();
    await flushed;
    expect(store.saved.map((s) => s._status)).toEqual(["completed"]);
  });

  it("a failed audit write leaves nothing for the next session to resume", async () => {
    let completions = 0;
    const path: PathDefinition = {
      ...twoSteps,
      onComplete: () => {
        completions++;
      },
    };
    const store = new MemoryStore();
    let failSaves = true;
    const save = store.save.bind(store);
    store.save = (key, state) => (failSaves ? Promise.reject(new Error("503")) : save(key, state));
    const errors: Error[] = [];
    const obs = persistence({ store, key: "k", strategy: "onComplete", onSaveError: (e) => errors.push(e) });
    const engine = new PathEngine({ observers: [obs] });
    await engine.start(path);
    await engine.next();
    failSaves = false;
    await obs.flush(); // mid-path, on beforeunload, as the docs advise
    failSaves = true;
    await engine.next(); // completes; the audit write fails
    await obs.flush();
    expect(errors).toHaveLength(1);
    expect(completions).toBe(1);

    const { engine: second, restored } = await restoreOrStart({ store, key: "k", path });
    expect(restored, "the next session resumed the finished path").toBe(false);
    await second.next();
    await second.next();
    expect(second.snapshot()?.status).toBe("completed");
    expect(completions, "each session submitted once").toBe(2);
  });
});

// ---------------------------------------------------------------------------
// restoreOrStart falls back to a fresh start on corrupt / stale state (S3)
// ---------------------------------------------------------------------------

// Generated too: P5 in persistence.properties.test.ts. Keep both: the
// examples say what happens; the properties say it holds everywhere.
describe("restoreOrStart — an unusable record never stops the app starting", () => {
  const path: PathDefinition = { id: "p", steps: [{ id: "a" }, { id: "b" }] };
  const good: SerializedPathState = {
    version: 2,
    pathId: "p",
    currentStepId: "b",
    earlierStepIds: ["a"],
    data: { name: "Ada" },
    visitedStepIds: ["a", "b"],
    pathStack: [],
    _status: "idle",
  };

  async function attempt(store: MemoryStore, extra: Record<string, unknown> = {}) {
    const errors: Error[] = [];
    const result = await restoreOrStart({
      store,
      key: "k",
      path,
      initialData: { name: "" },
      onRestoreError: (e: Error) => errors.push(e),
      ...extra,
    } as any);
    return { ...result, errors };
  }

  it("a draft saved by an earlier version of Pathwrite is reported and dropped", async () => {
    const store = new MemoryStore();
    const { currentStepId: _id, earlierStepIds: _earlier, ...rest } = good;
    store.records.set("k", { ...rest, version: 1, currentStepIndex: 1 } as unknown as SerializedPathState);
    const r = await attempt(store);
    expectFresh(r);
    expect(r.errors.map((e) => e.message)).toEqual([expect.stringContaining("version: 1")]);
    expect(store.records.has("k")).toBe(false);
  });

  it("a draft opens on its own step when one is added before it, and goes back when its step is removed", async () => {
    const store = new MemoryStore();
    store.records.set("k", good);
    const added = await attempt(store, {
      path: { id: "p", steps: [{ id: "a" }, { id: "new" }, { id: "b" }] },
    });
    expect(added.restored).toBe(true);
    expect(added.engine.snapshot()).toMatchObject({ stepId: "b", data: { name: "Ada" } });
    const removed = await attempt(store, { path: { id: "p", steps: [{ id: "a" }, { id: "c" }] } });
    expect(removed.engine.snapshot()).toMatchObject({ stepId: "a", data: { name: "Ada" } });
    expect(store.deletes).toBe(0);
  });

  it("a draft finishes on the old path if the changed one has a new id and the old one is passed too", async () => {
    const store = new MemoryStore();
    store.records.set("k", good);
    const changed: PathDefinition = { id: "p2", steps: [{ id: "a" }, { id: "new" }, { id: "b" }] };
    const draft = await attempt(store, { path: changed, pathDefinitions: { p: path } });
    expect(draft.engine.snapshot()).toMatchObject({ pathId: "p", stepId: "b" });
    store.records.clear();
    const fresh = await attempt(store, { path: changed, pathDefinitions: { p: path } });
    expect(fresh.engine.snapshot()).toMatchObject({ pathId: "p2", stepId: "a" });
  });

  it("a mistake in the path itself is reported before the store is touched, so the draft is kept", async () => {
    const store = { load: vi.fn(), save: vi.fn(), delete: vi.fn() };
    const broken: PathDefinition = { id: "p", steps: [{ id: "a" }, { id: "a" }] };
    await expect(restoreOrStart({ store, key: "k", path: broken })).rejects.toThrow(
      'Path "p" has more than one step with the id "a"'
    );
    for (const method of [store.load, store.save, store.delete]) expect(method).not.toHaveBeenCalled();
  });

  function expectFresh(r: { engine: PathEngine; restored: boolean }) {
    expect(r.restored).toBe(false);
    expect(r.engine.snapshot()?.stepId).toBe("a");
    expect(r.engine.snapshot()?.data).toEqual({ name: "" });
  }

  it("still restores a good record (control)", async () => {
    const store = new MemoryStore();
    store.records.set("k", good);
    const r = await attempt(store);
    expect(r.restored).toBe(true);
    expect(r.engine.snapshot()?.stepId).toBe("b");
    expect(r.errors).toHaveLength(0);
  });

  it("starts fresh, reports the error and drops the record when the path id is unknown (renamed path)", async () => {
    const store = new MemoryStore();
    store.records.set("k", { ...good, pathId: "old-name" });
    const r = await attempt(store);
    expectFresh(r);
    expect(r.errors).toHaveLength(1);
    expect(r.errors[0].message).toMatch(/old-name/);
    expect(store.records.has("k")).toBe(false);
  });

  it("keeps the saved progress when a StepChoice's select throws during the restore", async () => {
    const store = new MemoryStore();
    store.records.set("k", good);
    const choosing: PathDefinition = {
      id: "p",
      steps: [
        { id: "a" },
        {
          id: "b",
          select: () => {
            throw new Error("not loaded yet");
          },
          steps: [{ id: "form" }],
        },
      ],
    };
    const r = await attempt(store, { path: choosing });
    expect(r.restored).toBe(true);
    expect(r.engine.snapshot()).toMatchObject({ stepId: "b", data: { name: "Ada" } });
    expect(store.records.get("k")).toEqual(good);
  });

  it("starts fresh on a state version that never existed", async () => {
    const store = new MemoryStore();
    store.records.set("k", { ...good, version: 0 as any });
    const r = await attempt(store);
    expectFresh(r);
    expect(r.errors).toHaveLength(1);
    expect(store.records.has("k")).toBe(false);
  });

  it("starts fresh when the store cannot even load the record (corrupt JSON)", async () => {
    const store = new MemoryStore();
    store.records.set("k", good);
    store.load = () => Promise.reject(new SyntaxError("Unexpected token } in JSON"));
    const r = await attempt(store);
    expectFresh(r);
    expect(r.errors[0]).toBeInstanceOf(SyntaxError);
    expect(store.deletes).toBe(1);
  });

  it("starts fresh even when deleting the bad record also fails", async () => {
    const store = new MemoryStore();
    store.records.set("k", { ...good, pathId: "old-name" });
    store.delete = () => Promise.reject(new Error("delete failed"));
    const r = await attempt(store);
    expectFresh(r);
    expect(r.errors).toHaveLength(1); // the restore error; the delete failure is swallowed
  });

  it("without onRestoreError, warns on the console and still starts fresh", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const store = new MemoryStore();
    store.records.set("k", { ...good, pathId: "old-name" });
    const r = await restoreOrStart({ store, key: "k", path, initialData: { name: "" } });
    expectFresh(r);
    expect(warn).toHaveBeenCalledTimes(1);
    warn.mockRestore();
  });

  it("keeps the draft when the submission is refused, and shows why again next time", async () => {
    const refusing: PathDefinition = { ...path, onComplete: () => ({ allowed: false, reason: "Expired." }) };
    const store = new MemoryStore();
    const observer = persistence({ store, key: "k" });
    const { engine } = await attempt(store, { path: refusing, observers: [observer] });
    await engine.next();
    await engine.next();
    await observer.flush();
    expect(store.deletes).toBe(0);
    const r = await attempt(store, { path: refusing });
    expect(r.engine.snapshot()).toMatchObject({ stepId: "b", status: "idle", blockingError: "Expired." });
  });

  describe("with a sub-path open", () => {
    const sub: PathDefinition = { id: "restored-sub", steps: [{ id: "s" }] };
    const listed: PathDefinition = { ...path, subPaths: [sub] };

    async function draft(store: MemoryStore, root: PathDefinition, extra: Record<string, unknown> = {}) {
      const observer = persistence({ store, key: "k", strategy: "onEveryChange" });
      const first = await attempt(store, { path: root, observers: [observer], ...extra });
      await first.engine.startSubPath(sub, { note: "half" });
      await observer.flush();
      return attempt(store, { path: root, ...extra });
    }

    it("restores it when the path lists it in subPaths, without pathDefinitions", async () => {
      const r = await draft(new MemoryStore(), listed);
      expect(r.restored).toBe(true);
      expect(r.engine.snapshot()).toMatchObject({ pathId: "restored-sub", data: { note: "half" } });
    });

    it("warns when it is opened if nothing lists it", async () => {
      const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
      const r = await draft(new MemoryStore(), path);
      expect(r.restored).toBe(true);
      expect(r.engine.snapshot()).toMatchObject({ pathId: "p", nestingLevel: 0 });
      expect(warn).toHaveBeenCalledTimes(2);
      expect(warn.mock.calls[0][0]).toMatch(/"p" opened the sub-path "restored-sub"/);
      expect(warn.mock.calls[1][0]).toMatch(/"restored-sub" could not be reopened/);
      warn.mockRestore();
    });

    it("does not warn when pathDefinitions has it", async () => {
      const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
      const other: PathDefinition = { ...path, id: "other-root" };
      const r = await draft(new MemoryStore(), other, { pathDefinitions: { [sub.id]: sub } });
      expect(r.restored).toBe(true);
      expect(warn).not.toHaveBeenCalled();
      warn.mockRestore();
    });

    it("goes back to the step that opened it if a later version of the app renamed it", async () => {
      const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
      const store = new MemoryStore();
      const observer = persistence({ store, key: "k", strategy: "onEveryChange" });
      const first = await attempt(store, { path: listed, observers: [observer] });
      await first.engine.setData("name", "Ada");
      await first.engine.next();
      await first.engine.startSubPath(sub, { note: "half" });
      await observer.flush();
      expect(store.records.get("k")?.pathId).toBe("restored-sub");

      const r = await attempt(store, { path: { ...path, subPaths: [{ ...sub, id: "new-name" }] } });
      expect(r.restored).toBe(true);
      expect(r.engine.snapshot()).toMatchObject({
        pathId: "p",
        stepId: "b",
        nestingLevel: 0,
        data: { name: "Ada" },
      });
      expect(r.errors).toHaveLength(0);
      expect(store.deletes).toBe(0);
      expect(warn).toHaveBeenCalledTimes(1);
      expect(warn.mock.calls[0][0]).toMatch(/"restored-sub" could not be reopened/);
      warn.mockRestore();
    });

    it("starts fresh if the root path is the one that was renamed", async () => {
      const store = new MemoryStore();
      await draft(store, listed);
      const r = await attempt(store, { path: { ...listed, id: "new-root" } });
      expectFresh(r);
      expect(r.errors).toHaveLength(1);
    });
  });

  describe("when a newer version of Pathwrite saved the record", () => {
    // Nothing but the version can be relied on.
    const newer = { version: 3, somethingNew: true } as unknown as SerializedPathState;
    const holding = () => {
      const store = new MemoryStore();
      store.records.set("k", newer);
      return store;
    };

    it("rejects without onLoadFailed, and keeps the record", async () => {
      const store = holding();
      await expect(attempt(store)).rejects.toBeInstanceOf(NewerStateError);
      expect(store.records.get("k")).toBe(newer);
      expect(store.deletes).toBe(0);
    });

    it('asks onLoadFailed, and "startFresh" starts a new path', async () => {
      const onLoadFailed = vi.fn((_error: Error) => "startFresh" as const);
      const r = await attempt(holding(), { onLoadFailed });
      expectFresh(r);
      expect(onLoadFailed.mock.calls).toEqual([[expect.any(NewerStateError)]]);
      expect(r.errors).toHaveLength(0);
    });

    it("does the same when it comes through HttpStore", async () => {
      const fetch = vi.fn(async (_url: string, _init?: RequestInit) => new Response(JSON.stringify(newer)));
      const store = new HttpStore({ baseUrl: "/api", fetch: fetch as any });
      await expect(restoreOrStart({ store, key: "k", path })).rejects.toBeInstanceOf(NewerStateError);
      expect(fetch.mock.calls.map(([, init]) => init?.method)).toEqual(["GET"]);
    });
  });

  describe("when the store cannot be read", () => {
    const outage = new Error("HTTP 503: Service Unavailable");

    /** A store holding `good`, whose first `failures` loads fail. */
    function unreachable(failures: number) {
      const store = new MemoryStore();
      store.records.set("k", good);
      const load = store.load.bind(store);
      let loads = 0;
      store.load = (key) => (loads++ < failures ? Promise.reject(outage) : load(key));
      return store;
    }

    it("rejects without onLoadFailed, and leaves the record alone", async () => {
      const store = unreachable(1);
      const onRestoreError = vi.fn();
      await expect(restoreOrStart({ store, key: "k", path, onRestoreError })).rejects.toBe(outage);
      expect(onRestoreError).not.toHaveBeenCalled();
      expect(store.records.get("k")).toEqual(good);
    });

    it("rejects with an Error whatever the store threw", async () => {
      const store = new MemoryStore();
      store.load = () => Promise.reject("offline");
      const failure = await restoreOrStart({ store, key: "k", path }).catch((e: unknown) => e);
      expect(failure).toBeInstanceOf(Error);
      expect((failure as Error).message).toBe("offline");
    });

    it('"retry" loads again, asking each time it fails, and restores the record', async () => {
      const onLoadFailed = vi.fn(() => "retry" as const);
      const r = await attempt(unreachable(2), { onLoadFailed });
      expect(onLoadFailed.mock.calls).toEqual([[outage], [outage]]);
      expect(r.restored).toBe(true);
      expect(r.engine.snapshot()).toMatchObject({ stepId: "b", data: { name: "Ada" } });
      expect(r.errors).toHaveLength(0);
    });

    it('"startFresh" starts a new path, once the answer arrives', async () => {
      const r = await attempt(unreachable(1), { onLoadFailed: async () => "startFresh" });
      expectFresh(r);
      expect(r.errors).toHaveLength(0);
    });

    it("rejects with what onLoadFailed throws", async () => {
      const left = new Error("the user left");
      const onLoadFailed = () => Promise.reject(left);
      await expect(attempt(unreachable(1), { onLoadFailed })).rejects.toBe(left);
    });

    it("does not take a missing answer as leave to start fresh", async () => {
      await expect(attempt(unreachable(1), { onLoadFailed: () => undefined })).rejects.toBe(outage);
    });

    it("does not ask about a record that was read but is unusable", async () => {
      const store = new MemoryStore();
      store.records.set("k", { ...good, pathId: "old-name" });
      const onLoadFailed = vi.fn();
      expectFresh(await attempt(store, { onLoadFailed }));
      expect(onLoadFailed).not.toHaveBeenCalled();
    });
  });
});

// ---------------------------------------------------------------------------
// HttpStore — every HeadersInit form reaches the request (review finding S4)
// ---------------------------------------------------------------------------

describe("HttpStore — every HeadersInit form reaches the request", () => {
  /** Read a header from whatever shape the store handed to fetch. */
  function sent(fetchMock: { mock: { calls: unknown[][] } }, method: string, name: string): string | null {
    const call = fetchMock.mock.calls.find((c) => (c[1] as RequestInit | undefined)?.method === method);
    expect(call, `${method} request`).toBeDefined();
    return new Headers((call![1] as RequestInit).headers).get(name);
  }

  async function exercise(headers: HttpStoreOptions["headers"]) {
    const fetchMock = vi.fn(() =>
      Promise.resolve({
        ok: true,
        status: 200,
        statusText: "OK",
        json: () => Promise.resolve(null),
      } as Response)
    );
    const store = new HttpStore({ baseUrl: "/api", fetch: fetchMock as any, headers });
    await store.save("k", mockState);
    await store.load("k");
    await store.delete("k");
    return fetchMock;
  }

  it("a Headers instance is sent on PUT, GET and DELETE", async () => {
    const f = await exercise(new Headers({ Authorization: "Bearer h-1" }));
    for (const m of ["PUT", "GET", "DELETE"]) expect(sent(f, m, "Authorization")).toBe("Bearer h-1");
  });

  it("a function returning a Headers instance is sent", async () => {
    const f = await exercise(async () => new Headers({ Authorization: "Bearer h-2" }));
    for (const m of ["PUT", "GET", "DELETE"]) expect(sent(f, m, "Authorization")).toBe("Bearer h-2");
  });

  it("an array of [name, value] tuples is sent", async () => {
    const f = await exercise([["Authorization", "Bearer h-3"]]);
    for (const m of ["PUT", "GET", "DELETE"]) expect(sent(f, m, "Authorization")).toBe("Bearer h-3");
  });

  it("a plain object still works and keeps Content-Type on PUT/GET", async () => {
    const f = await exercise({ Authorization: "Bearer h-4" });
    for (const m of ["PUT", "GET", "DELETE"]) expect(sent(f, m, "Authorization")).toBe("Bearer h-4");
    expect(sent(f, "PUT", "Content-Type")).toBe("application/json");
    expect(sent(f, "GET", "Content-Type")).toBe("application/json");
  });

  it("user headers override the defaults whatever their form (as a plain object always could)", async () => {
    const asObject = await exercise({ "Content-Type": "application/vnd.api+json" });
    expect(sent(asObject, "PUT", "Content-Type")).toBe("application/vnd.api+json");
    const asHeaders = await exercise(new Headers({ "Content-Type": "application/vnd.api+json" }));
    expect(sent(asHeaders, "PUT", "Content-Type")).toBe("application/vnd.api+json");
  });
});

// ---------------------------------------------------------------------------
// onNext saves when a sub-path returns to its parent (review finding S5)
// ---------------------------------------------------------------------------

// Generated too: P3 in persistence.properties.test.ts. Keep both: the
// examples say what happens; the properties say it holds everywhere.
describe("persistence onNext — returning from a sub-path is persisted", () => {
  const parent: PathDefinition = {
    id: "parent",
    steps: [{ id: "p1", onSubPathComplete: (_id, data) => ({ child: data.answer }) }, { id: "p2" }],
  };
  const child: PathDefinition = { id: "child", steps: [{ id: "c1" }, { id: "c2" }] };
  const defs = { parent, child };

  async function runToSubPathEnd(store: MemoryStore) {
    const engine = new PathEngine({ observers: [persistence({ store, key: "k", strategy: "onNext" })] });
    await engine.start(parent);
    await engine.startSubPath(child);
    await engine.setData("answer", 42);
    await engine.next(); // c1 → c2: saved inside the sub-path
    await flush();
    expect(store.records.get("k")?.pathId).toBe("child");
    expect(store.records.get("k")?.pathStack).toHaveLength(1);
    return engine;
  }

  it("saves the parent state when the sub-path completes and the parent resumes", async () => {
    const store = new MemoryStore();
    const engine = await runToSubPathEnd(store);

    await engine.next(); // c2 → completes the child, parent resumes on p1
    await flush();
    const rec = store.records.get("k")!;
    expect(rec.pathId).toBe("parent");
    expect(rec.pathStack).toHaveLength(0);
    expect(rec.data).toMatchObject({ child: 42 });
  });

  it("a restore after the sub-path completed lands on the parent, not inside the finished sub-path", async () => {
    const store = new MemoryStore();
    const engine = await runToSubPathEnd(store);
    await engine.next();
    await flush();

    const { engine: restored, restored: wasRestored } = await restoreOrStart({
      store,
      key: "k",
      path: parent,
      pathDefinitions: defs,
    });
    expect(wasRestored).toBe(true);
    const s = restored.snapshot()!;
    expect(s.pathId).toBe("parent");
    expect(s.stepId).toBe("p1");
    expect(s.nestingLevel).toBe(0);
    expect(s.data).toMatchObject({ child: 42 });
  });

  it("saves the parent state when the sub-path is cancelled back to the parent", async () => {
    const store = new MemoryStore();
    const engine = await runToSubPathEnd(store);

    await engine.cancel(); // back to the parent on p1
    await flush();
    const rec = store.records.get("k")!;
    expect(rec.pathId).toBe("parent");
    expect(rec.pathStack).toHaveLength(0);
  });
});

// ---------------------------------------------------------------------------
// completionBehaviour "reset": delete must not land after the fresh save (S6)
// ---------------------------------------------------------------------------

/** In-memory store with a slow delete and an instant save, logging completion order. */
class SlowDeleteStore {
  public records = new Map<string, SerializedPathState>();
  public completed: string[] = [];
  private releaseDelete: (() => void) | null = null;

  save(key: string, state: SerializedPathState): Promise<void> {
    this.records.set(key, JSON.parse(JSON.stringify(state)));
    this.completed.push("save");
    return Promise.resolve();
  }
  load(key: string): Promise<SerializedPathState | null> {
    return Promise.resolve(this.records.get(key) ?? null);
  }
  delete(key: string): Promise<void> {
    return new Promise<void>((resolve) => {
      this.releaseDelete = () => {
        this.records.delete(key);
        this.completed.push("delete");
        resolve();
      };
    });
  }
  get deletePending(): boolean {
    return this.releaseDelete !== null;
  }
  release(): void {
    const r = this.releaseDelete;
    this.releaseDelete = null;
    r?.();
  }
}

// Generated too: P4 in persistence.properties.test.ts. Keep both: the
// examples say what happens; the properties say it holds everywhere.
describe("persistence — a save queued before completion does not run after it", () => {
  // A save requested before the path completed, still waiting behind a slow
  // one, used to run after `completed` and write the finished path once more
  // before the delete. Harmless at rest, but a write of a finished path all
  // the same, and the kind P4 forbids.
  it("only the delete follows completion", async () => {
    const threeSteps: PathDefinition = { id: "p", steps: [{ id: "s1" }, { id: "s2" }, { id: "s3" }] };
    const store = new SlowStore();
    const obs = persistence({ store, key: "k", strategy: "onNext" });
    const engine = new PathEngine({ observers: [obs] });
    await engine.start(threeSteps);
    await engine.next(); // save of s2, in flight
    await engine.next(); // save of s3, queued behind it
    await engine.next(); // completes: the delete is queued last
    while (store.inFlight) {
      store.release();
      await flush();
    }
    await obs.flush();
    expect(store.saved.map((s) => s.currentStepId)).toEqual(["s2"]);
  });
});

/** Holds every operation until released, and records the order they land in. */
class GatedStore {
  records = new Map<string, SerializedPathState>();
  completed: string[] = [];
  private gates: Array<() => void> = [];
  private hold<T>(kind: string, op: () => T): Promise<T> {
    return new Promise<T>((resolve) =>
      this.gates.push(() => {
        this.completed.push(kind);
        resolve(op());
      })
    );
  }
  save(key: string, state: SerializedPathState) {
    return this.hold("save", () => void this.records.set(key, JSON.parse(JSON.stringify(state))));
  }
  load(key: string) {
    return Promise.resolve(this.records.get(key) ?? null);
  }
  delete(key: string) {
    return this.hold("delete", () => void this.records.delete(key));
  }
  /** Releases operations one at a time, in order, until none is waiting. */
  async releaseAll() {
    for (let i = 0; i < 50; i++) {
      await flush();
      const next = this.gates.shift();
      if (!next) return;
      next();
    }
  }
}

// Generated too: P1 and P3 in persistence.properties.test.ts. Keep both: the
// examples say what happens; the properties say it holds everywhere.
describe("persistence — a completion delete never outlives the next session", () => {
  const resetting: PathDefinition = {
    id: "kiosk",
    steps: [{ id: "a" }, { id: "b" }],
    completionBehaviour: "reset",
  };

  it("the fresh session's save lands after the completion delete, so the new session survives", async () => {
    const store = new SlowDeleteStore();
    const engine = new PathEngine({
      observers: [persistence({ store, key: "k", strategy: "onEveryChange" })],
    });
    await engine.start(resetting);
    await engine.next(); // → b
    await flush();
    expect(store.records.get("k")?.currentStepId).toBe("b");

    await engine.next(); // completes → delete (slow) → restart → fresh save
    await flush();
    expect(store.deletePending).toBe(true);
    store.release(); // the DELETE finally lands
    await flush();
    await flush();

    expect(store.completed.slice(-2)).toEqual(["delete", "save"]);
    expect(store.records.has("k")).toBe(true);
    expect(store.records.get("k")?.currentStepId).toBe("a");
    expect(store.records.get("k")?._status).toBe("idle");
  });

  // Found by the generated properties (P3). A save already waiting in the
  // queue when the path completed sat *ahead* of the completion delete, and
  // the new session's save request was folded into it: it wrote the new
  // session, the delete then wiped it, and nothing was left to save it again.
  it("a save waiting at completion does not swallow the new session's save", async () => {
    const store = new GatedStore();
    const obs = persistence({ store, key: "k", strategy: "onEveryChange" });
    const engine = new PathEngine({ observers: [obs] });
    await engine.start(resetting); // save of a, held
    await engine.next(); // → b: a save requested, waiting behind it
    await engine.next(); // completes → delete → restart → the new session's save
    await store.releaseAll();
    await obs.flush();
    await store.releaseAll();

    expect(store.completed.at(-1)).toBe("save");
    expect(store.records.get("k")?.currentStepId).toBe("a");
    expect(store.records.get("k")?._status).toBe("idle");
  });

  it("with onNext the first next() of the new session also lands after the delete", async () => {
    const store = new SlowDeleteStore();
    const engine = new PathEngine({ observers: [persistence({ store, key: "k", strategy: "onNext" })] });
    await engine.start(resetting);
    await engine.next();
    await engine.next(); // completes; delete pending; engine restarted on a
    await flush();
    await engine.next(); // new session → b: save requested while delete is pending
    await flush();
    store.release();
    await flush();
    await flush();

    expect(store.completed.slice(-2)).toEqual(["delete", "save"]);
    expect(store.records.get("k")?.currentStepId).toBe("b");
  });
});

// The completion delete is there so a finished path's data does not stay in
// storage. When it fails, the record written in its place only has to say
// "finished" for restoreOrStart to start fresh, which never reads its data.
describe("persistence — the record left by a failed completion delete holds no data", () => {
  it("is marked completed and carries none of what the user entered", async () => {
    const store = new MemoryStore();
    store.delete = () => Promise.reject(new Error("HTTP 500"));
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const observer = persistence({ store, key: "k", strategy: "onNext" });
    const engine = new PathEngine({ observers: [observer] });
    const path: PathDefinition = { id: "p", steps: [{ id: "a" }, { id: "b" }] };
    await engine.start(path, { name: "", card: "" });
    await engine.setData("name", "Ada");
    await engine.next();
    await engine.setData("card", "4111 1111 1111 1111");
    await engine.next(); // completes; the delete fails
    await observer.flush();
    warn.mockRestore();

    const rec = store.records.get("k")!;
    expect(rec._status).toBe("completed");
    expect(rec.data, "the user's data outlived the path").toEqual({});
    expect(rec.pathStack).toEqual([]);

    const { restored } = await restoreOrStart({ store, key: "k", path });
    expect(restored).toBe(false);
  });
});

// A top-level cancel discards the saved record by default (N2,
// docs/proposals/narrowing.md): the next session starts fresh rather than
// resuming a path the user threw away. `cancelBehaviour: "keep"` is the old
// behaviour, for apps whose Cancel means "close for now".
describe("persistence — a top-level cancel discards the saved record", () => {
  const threeSteps: PathDefinition = { id: "p", steps: [{ id: "s1" }, { id: "s2" }, { id: "s3" }] };

  it("deletes the record, so the next session starts fresh (the default)", async () => {
    const store = new MemoryStore();
    const engine = new PathEngine({ observers: [persistence({ store, key: "k", strategy: "onNext" })] });
    await engine.start(threeSteps, { name: "" });
    await engine.setData("name", "Ada");
    await engine.next();
    await flush();
    expect(store.records.has("k")).toBe(true);

    await engine.cancel();
    await flush();
    expect(store.records.has("k"), "the cancelled path's record is still there").toBe(false);

    const { restored } = await restoreOrStart({ store, key: "k", path: threeSteps });
    expect(restored).toBe(false);
  });

  it('cancelBehaviour: "keep" leaves it, and the next session resumes', async () => {
    const store = new MemoryStore();
    const engine = new PathEngine({
      observers: [persistence({ store, key: "k", strategy: "onNext", cancelBehaviour: "keep" })],
    });
    await engine.start(threeSteps);
    await engine.next();
    await engine.cancel();
    await flush();
    expect(store.deletes).toBe(0);

    const { engine: second, restored } = await restoreOrStart({ store, key: "k", path: threeSteps });
    expect(restored).toBe(true);
    expect(second.snapshot()?.stepId).toBe("s2");
  });

  it("a save on the wire at cancel lands first, and the delete after it", async () => {
    // A slow save and an instant delete: only the queue keeps them in order.
    const store = new MemoryStore();
    const save = store.save.bind(store);
    let land: () => void = () => {};
    store.save = (key, state) =>
      new Promise<void>((resolve) => {
        land = () => void save(key, state).then(resolve);
      });
    const engine = new PathEngine({ observers: [persistence({ store, key: "k", strategy: "onNext" })] });
    await engine.start(threeSteps);
    await engine.next(); // a save of s2, held on the wire
    await engine.cancel();
    await flush();
    land();
    await flush();
    await flush();
    expect(store.deletes).toBe(1);
    expect(store.records.has("k"), "the save landed after the delete").toBe(false);
  });

  it("a debounced save pending at cancel does not bring the record back", async () => {
    vi.useFakeTimers();
    try {
      const store = new MemoryStore();
      const engine = new PathEngine({
        observers: [persistence({ store, key: "k", strategy: "onEveryChange", debounceMs: 100 })],
      });
      await engine.start(threeSteps, { name: "" });
      await vi.advanceTimersByTimeAsync(200);
      await engine.setData("name", "Ada"); // arms the debounce
      await engine.cancel();
      await vi.advanceTimersByTimeAsync(200);
      expect(store.records.has("k"), "the debounced save re-created the record").toBe(false);
    } finally {
      vi.useRealTimers();
    }
  });

  // "Start over": cancel and start again while saves are still waiting. The
  // new session's save must queue behind the delete; folded into a save
  // already waiting ahead of it, it ran first and the delete wiped it.
  it("a new path started right after a discard is saved, not wiped by the delete", async () => {
    const store = new GatedStore();
    const engine = new PathEngine({
      observers: [persistence({ store, key: "k", strategy: "onEveryChange" })],
    });
    await engine.start(threeSteps, { name: "" }); // a save, held on the wire
    await engine.setData("name", "Ada"); // a second save, waiting behind it
    await engine.cancel(); // the delete, queued
    await engine.start(threeSteps, { name: "Grace" }); // the new session
    await store.releaseAll();
    expect(store.records.get("k")?.data, "the new session was wiped").toEqual({ name: "Grace" });
  });

  // Found by P3 over generated runs. A save requested in one session and still
  // waiting when it was discarded used to run after the next start: it wrote
  // the new session ahead of the delete and marked it saved, the delete wiped
  // it, and the next flush() had nothing to write.
  it("a save waiting at a discard does not mark the next session saved", async () => {
    const store = new GatedStore();
    const obs = persistence({ store, key: "k", strategy: "onSubPathComplete" });
    const engine = new PathEngine({ observers: [obs] });
    await engine.start(threeSteps);
    await engine.cancel(); // delete #1, held
    await engine.start(threeSteps);
    void obs.flush(); // a save, waiting behind delete #1
    await engine.cancel(); // delete #2, behind the save
    await engine.start(threeSteps, { name: "Grace" });
    await store.releaseAll();
    void obs.flush(); // beforeunload
    await store.releaseAll();
    expect(store.records.get("k")?.data, "the live session has no record").toEqual({ name: "Grace" });
  });

  it("flush() after a discard writes nothing; a new start saves again", async () => {
    const store = new MemoryStore();
    const obs = persistence({ store, key: "k", strategy: "onEveryChange" });
    const engine = new PathEngine({ observers: [obs] });
    await engine.start(threeSteps, { name: "" });
    await engine.setData("name", "Ada");
    await engine.cancel();
    await obs.flush(); // beforeunload
    expect(store.records.has("k"), "flush() re-created the discarded record").toBe(false);

    await engine.start(threeSteps, { name: "" });
    await obs.flush();
    expect(store.records.get("k")?.currentStepId).toBe("s1");
  });

  it("cancelling a sub-path deletes nothing: the parent is still in progress", async () => {
    const store = new MemoryStore();
    const sub: PathDefinition = { id: "sub", steps: [{ id: "x" }] };
    const engine = new PathEngine({ observers: [persistence({ store, key: "k", strategy: "onNext" })] });
    await engine.start(threeSteps);
    await engine.next();
    await engine.startSubPath(sub);
    await engine.cancel(); // back to the parent
    await flush();
    expect(store.deletes).toBe(0);
    expect(store.records.get("k")?.currentStepId).toBe("s2");
  });

  it("under onComplete, a cancel leaves an earlier audit record in place", async () => {
    const store = new MemoryStore();
    const obs = persistence({ store, key: "k", strategy: "onComplete" });
    const engine = new PathEngine({ observers: [obs] });
    await engine.start({ id: "p", steps: [{ id: "a" }] });
    await engine.next(); // completes; the audit record
    await obs.flush();
    await engine.start({ id: "p", steps: [{ id: "a" }, { id: "b" }] });
    await engine.cancel();
    await obs.flush();
    expect(store.deletes).toBe(0);
    expect(store.records.get("k")?._status).toBe("completed");
  });
});

// ---------------------------------------------------------------------------
// persistence().flush() / dispose() (review: debounce timer outlives the host)
// ---------------------------------------------------------------------------

// Generated too: P3 in persistence.properties.test.ts. Keep both: the
// examples say what happens; the properties say it holds everywhere.
describe("persistence — flush() and dispose()", () => {
  const twoSteps: PathDefinition = { id: "p", steps: [{ id: "a" }, { id: "b" }] };
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("dispose() cancels a pending debounced save and ignores later events", async () => {
    const store = new MemoryStore();
    const obs = persistence({ store, key: "k", strategy: "onEveryChange", debounceMs: 500 });
    const engine = new PathEngine({ observers: [obs] });
    await engine.start(twoSteps);
    await engine.setData("name", "Ada"); // schedules a save in 500 ms
    obs.dispose();
    await vi.advanceTimersByTimeAsync(1000);
    expect(store.records.has("k")).toBe(false);

    await engine.setData("name", "Grace"); // after dispose: nothing scheduled
    await vi.advanceTimersByTimeAsync(1000);
    expect(store.records.has("k")).toBe(false);
  });

  it("flush() saves the latest state immediately and cancels the pending timer", async () => {
    const store = new MemoryStore();
    const obs = persistence({ store, key: "k", strategy: "onEveryChange", debounceMs: 500 });
    const engine = new PathEngine({ observers: [obs] });
    await engine.start(twoSteps);
    await engine.setData("name", "Ada");
    await obs.flush(); // e.g. on beforeunload / unmount
    expect(store.records.get("k")?.data).toEqual({ name: "Ada" });

    const before = store.records.get("k");
    await vi.advanceTimersByTimeAsync(1000); // the debounce timer must not fire a second save
    expect(store.records.get("k")).toBe(before);
  });

  it("flush() resolves only once an in-flight save has landed", async () => {
    const store = new SlowStore();
    const obs = persistence({ store, key: "k", strategy: "onNext" });
    const engine = new PathEngine({ observers: [obs] });
    await engine.start(twoSteps);
    await engine.next(); // save #1 in flight (slow)
    let flushed = false;
    const p = obs.flush().then(() => {
      flushed = true;
    });
    await Promise.resolve();
    expect(flushed).toBe(false);
    store.release();
    await p;
    expect(flushed).toBe(true);
    expect(store.saved).toHaveLength(1);
  });

  // A failed save is not a save: flush() must still write what it lost.
  // Without this, a 503 on one step left the store a step behind the engine,
  // and the flush() an app runs on beforeunload wrote nothing.
  it("flush() writes again after a save failed", async () => {
    const store = new SlowStore();
    const obs = persistence({ store, key: "k", strategy: "onNext", onSaveError: () => {} });
    const engine = new PathEngine({ observers: [obs] });
    await engine.start(twoSteps);
    await engine.next(); // the save of step b is in flight
    store.failNext = true;
    store.release(); // ... and fails
    await vi.advanceTimersByTimeAsync(0);
    expect(store.saved).toHaveLength(0);

    const flushed = obs.flush(); // e.g. beforeunload, once the network is back
    await vi.advanceTimersByTimeAsync(0);
    store.release();
    await flushed;
    expect(store.saved.map((s) => s.currentStepId)).toEqual(["b"]);
  });

  it("flush() before any event resolves without saving", async () => {
    const store = new MemoryStore();
    const obs = persistence({ store, key: "k" });
    await expect(obs.flush()).resolves.toBeUndefined();
    expect(store.records.size).toBe(0);
  });

  it("flush() with the manual strategy saves the current state on demand", async () => {
    const store = new MemoryStore();
    const obs = persistence({ store, key: "k", strategy: "manual" });
    const engine = new PathEngine({ observers: [obs] });
    await engine.start(twoSteps);
    await engine.next();
    expect(store.records.has("k")).toBe(false);
    await obs.flush();
    expect(store.records.get("k")?.currentStepId).toBe("b");
  });
});

// ---------------------------------------------------------------------------
// HttpStore.load — 204 / empty body / malformed record (review item)
// ---------------------------------------------------------------------------

describe("HttpStore.load — response handling", () => {
  function fetchWith(status: number, body: string | null, ok = status >= 200 && status < 300) {
    return vi.fn(() =>
      Promise.resolve({
        ok,
        status,
        statusText: "x",
        text: () => Promise.resolve(body ?? ""),
        json: () =>
          body
            ? Promise.resolve(JSON.parse(body))
            : Promise.reject(new SyntaxError("Unexpected end of JSON input")),
      } as unknown as Response)
    );
  }

  it("returns null for 204 No Content", async () => {
    const store = new HttpStore({ baseUrl: "/api", fetch: fetchWith(204, null) as any });
    await expect(store.load("k")).resolves.toBeNull();
  });

  it("returns null for a 200 with an empty body", async () => {
    const store = new HttpStore({ baseUrl: "/api", fetch: fetchWith(200, "") as any });
    await expect(store.load("k")).resolves.toBeNull();
  });

  it("rejects, via onError, when the body is not JSON", async () => {
    const onError = vi.fn();
    const store = new HttpStore({
      baseUrl: "/api",
      fetch: fetchWith(200, "<html>oops</html>") as any,
      onError,
    });
    await expect(store.load("k")).rejects.toThrow(/JSON/);
    expect(onError).toHaveBeenCalledWith(expect.any(Error), "load", "k");
  });

  it("rejects when the JSON is not a SerializedPathState", async () => {
    const store = new HttpStore({
      baseUrl: "/api",
      fetch: fetchWith(200, JSON.stringify({ hello: "world" })) as any,
    });
    await expect(store.load("k")).rejects.toThrow(/SerializedPathState/);
    const bad = new HttpStore({
      baseUrl: "/api",
      fetch: fetchWith(
        200,
        JSON.stringify({
          version: 3,
          pathId: "p",
          currentStepId: "a",
          earlierStepIds: [],
          data: {},
          visitedStepIds: [],
          pathStack: [],
          _status: "idle",
        })
      ) as any,
    });
    await expect(bad.load("k")).rejects.toThrow(/version/);
  });

  it("still returns a valid record", async () => {
    const store = new HttpStore({ baseUrl: "/api", fetch: fetchWith(200, JSON.stringify(mockState)) as any });
    await expect(store.load("k")).resolves.toEqual(mockState);
  });
});

describe("HttpStore.load — JSON null body", () => {
  it("returns null for a JSON `null` body (nothing stored)", async () => {
    const fetchNull = vi.fn(() =>
      Promise.resolve({
        ok: true,
        status: 200,
        statusText: "OK",
        text: () => Promise.resolve("null"),
        json: () => Promise.resolve(null),
      } as unknown as Response)
    );
    const store = new HttpStore({ baseUrl: "/api", fetch: fetchNull as any });
    await expect(store.load("k")).resolves.toBeNull();
  });
});

// ---------------------------------------------------------------------------
// HttpStore — credentials, signal, timeoutMs (review item)
// ---------------------------------------------------------------------------

describe("HttpStore — credentials, signal and timeout", () => {
  /** A fetch that never resolves on its own but rejects when its signal aborts. */
  function hangingFetch() {
    return vi.fn(
      (_url: string, init?: RequestInit) =>
        new Promise<Response>((_resolve, reject) => {
          if (init?.signal?.aborted) {
            reject(init.signal.reason ?? new Error("aborted"));
            return;
          }
          init?.signal?.addEventListener("abort", () => reject(init.signal!.reason ?? new Error("aborted")));
        })
    );
  }

  it("forwards credentials on every request", async () => {
    const fetchMock = vi.fn(() =>
      Promise.resolve({
        ok: true,
        status: 200,
        statusText: "OK",
        text: () => Promise.resolve("null"),
      } as unknown as Response)
    );
    const store = new HttpStore({ baseUrl: "/api", fetch: fetchMock as any, credentials: "include" });
    await store.save("k", mockState);
    await store.load("k");
    await store.delete("k");
    for (const call of fetchMock.mock.calls as unknown as [string, RequestInit][])
      expect(call[1].credentials).toBe("include");
  });

  it("aborts a request that exceeds timeoutMs and reports it through onError", async () => {
    vi.useFakeTimers();
    try {
      const onError = vi.fn();
      const store = new HttpStore({ baseUrl: "/api", fetch: hangingFetch() as any, timeoutMs: 500, onError });
      const p = store.load("k");
      const settled = p.then(
        () => "resolved",
        (e: Error) => e.message
      );
      await vi.advanceTimersByTimeAsync(600);
      expect(await settled).toMatch(/timed out after 500 ms/);
      expect(onError).toHaveBeenCalledWith(expect.any(Error), "load", "k");
    } finally {
      vi.useRealTimers();
    }
  });

  it("aborts when the caller's signal aborts", async () => {
    const ac = new AbortController();
    const store = new HttpStore({ baseUrl: "/api", fetch: hangingFetch() as any, signal: ac.signal });
    const p = store.save("k", mockState);
    const settled = p.then(
      () => "resolved",
      (e: Error) => e.message
    );
    ac.abort(new Error("leaving page"));
    expect(await settled).toBe("leaving page");
  });

  it("sends no signal or credentials when none are configured", async () => {
    const fetchMock = vi.fn(() =>
      Promise.resolve({
        ok: true,
        status: 200,
        statusText: "OK",
        text: () => Promise.resolve("null"),
      } as unknown as Response)
    );
    const store = new HttpStore({ baseUrl: "/api", fetch: fetchMock as any });
    await store.load("k");
    const init = (fetchMock.mock.calls[0] as unknown as [string, RequestInit])[1];
    expect(init.signal).toBeUndefined();
    expect(init.credentials).toBeUndefined();
  });
});

// A restart over a finished path is announced while the old path is still in
// place, for as long as the new one's first `shouldSkip` takes (B-030).
describe("persistence — flush() while a finished path restarts", () => {
  it.each(["onNext", "onEveryChange"] as const)(
    "does not save the finished path as resumable, and saves the new run (%s)",
    async (strategy) => {
      const store = new MemoryStore();
      let release: (() => void) | null = null;
      let hold = false;
      const path: PathDefinition = {
        id: "p",
        steps: [
          {
            id: "a",
            shouldSkip: () => (hold ? new Promise<boolean>((r) => (release = () => r(false))) : false),
          },
          { id: "b" },
        ],
      };
      const observer = persistence({ store, key: "k", strategy });
      const engine = new PathEngine({ observers: [observer] });
      await engine.start(path, { name: "" });
      await engine.setData("name", "Ada");
      await engine.next();
      await engine.next();
      await observer.flush();
      expect(engine.snapshot()?.status).toBe("completed");
      expect(store.records.has("k")).toBe(false);

      hold = true;
      const restarting = engine.restart();
      await observer.flush(); // the tab is closing
      expect(store.records.get("k")).toBeUndefined();

      release!();
      await restarting;
      await observer.flush();
      expect(store.records.get("k")).toMatchObject({ currentStepId: "a", data: { name: "" } });
    }
  );
});

// A real server, because what matters is how fetch() behaves once the headers
// have arrived and the body has not (B-031).
describe("HttpStore — keepalive", () => {
  /** A store whose requests stay open until `finish()`, and whether each used keepalive. */
  function openRequests() {
    const used: Record<string, boolean> = {};
    const waiting: (() => void)[] = [];
    const fetch = vi.fn((url: string, init: RequestInit) => {
      used[`${init.method} ${url}`] = init.keepalive === true;
      return new Promise((resolve) => waiting.push(() => resolve(new Response("{}"))));
    });
    const store = new HttpStore({ baseUrl: "", saveUrl: (k) => k, deleteUrl: (k) => k, fetch: fetch as any });
    const sent = (n: number) => vi.waitFor(() => expect(fetch).toHaveBeenCalledTimes(n));
    return { store, used, sent, finish: () => waiting.splice(0).forEach((done) => done()) };
  }
  // Three bytes a character, so a limit counted in characters would let it through.
  const holding = (kilobytes: number) => ({
    ...mockState,
    data: { note: "€".repeat((kilobytes * 1024) / 3) },
  });

  it("is used for writes, so that one made as the user leaves arrives, but not for loading", async () => {
    const { store, used, sent, finish } = openRequests();
    const all = [store.save("a", mockState), store.delete("b"), store.load("c").catch(() => {})];
    await sent(3);
    finish();
    await Promise.all(all);
    expect(used).toEqual({ "PUT a": true, "DELETE b": true, "GET /state/c": false });
  });

  it("is not used where a browser would refuse it: over 64 KB in all requests that are open", async () => {
    const { store, used, sent, finish } = openRequests();
    const first = [
      store.save("too big", holding(70)),
      store.save("a", holding(40)),
      store.save("b", holding(40)),
    ];
    await sent(3);
    expect(used).toEqual({ "PUT too big": false, "PUT a": true, "PUT b": false });
    finish();
    await Promise.all(first);
    const next = store.save("c", holding(40));
    await sent(4);
    expect(used["PUT c"]).toBe(true);
    finish();
    await next;
  });
});

describe("HttpStore — a response that stalls part way through its body", () => {
  let server: Server;
  let baseUrl: string;
  let headersSent: Promise<void>;

  beforeEach(async () => {
    let sent!: () => void;
    headersSent = new Promise((r) => (sent = r));
    server = createServer((_req, res) => {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.write('{"version":1,', () => sent()); // and never ends
    });
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });

  afterEach(async () => {
    server.closeAllConnections();
    await new Promise((r) => server.close(r));
  });

  it("load() gives up after timeoutMs", async () => {
    const onError = vi.fn();
    const store = new HttpStore({ baseUrl, timeoutMs: 100, onError });
    await expect(store.load("k")).rejects.toThrow(/timed out after 100 ms/);
    expect(onError).toHaveBeenCalledTimes(1);
  }, 2000);

  it("load() gives up when the caller's signal aborts", async () => {
    const ac = new AbortController();
    const store = new HttpStore({ baseUrl, signal: ac.signal });
    const loading = store.load("k");
    void headersSent.then(() => setTimeout(() => ac.abort(new Error("leaving page")), 50));
    await expect(loading).rejects.toThrow("leaving page");
  }, 2000);
});

// Found by a real app (algo inventory): React runs one page's cleanup and the
// next page's effect in the same turn, so nothing can be awaited in between.
describe("a draft that is reopened as it is being closed", () => {
  const path: PathDefinition = { id: "p", steps: [{ id: "a" }, { id: "b" }] };
  const open = (store: PathStore) => {
    const saver = persistence({ store, key: "k", strategy: "onEveryChange", debounceMs: 400 });
    return restoreOrStart({ store, key: "k", path, initialData: { name: "" }, observers: [saver] }).then(
      (r) => ({
        ...r,
        saver,
      })
    );
  };

  /** A backend whose writes take longer than its reads. */
  class SlowStore extends MemoryStore {
    override async save(key: string, state: SerializedPathState): Promise<void> {
      await new Promise((resolve) => setTimeout(resolve, 20));
      await super.save(key, state);
    }
  }

  it.each([
    ["localStorage", () => new LocalStorageStore({ storage: null })],
    ["a slow backend", () => new SlowStore()],
  ])("has everything that was typed (%s)", async (_name, make) => {
    const store = make();
    const first = await open(store);
    await first.engine.setData("name", "Ada");

    void first.saver.flush().then(() => first.saver.dispose());
    const second = await open(store);

    expect(second.restored).toBe(true);
    expect(second.engine.snapshot()?.data).toEqual({ name: "Ada" });
  });

  it("has everything that was typed when each page makes its own LocalStorageStore", async () => {
    const kept = new Map<string, string>();
    const storage = {
      getItem: (k: string) => kept.get(k) ?? null,
      setItem: (k: string, v: string) => void kept.set(k, v),
      removeItem: (k: string) => void kept.delete(k),
    };
    const first = await open(new LocalStorageStore({ storage }));
    await first.engine.setData("name", "Ada");
    void first.saver.flush();
    const second = await open(new LocalStorageStore({ storage }));
    expect(second.engine.snapshot()?.data).toEqual({ name: "Ada" });
  });

  it("is not held up by a save of another draft", async () => {
    const store = new MemoryStore();
    store.save = () => new Promise(() => {}); // never answers
    const saver = persistence({ store, key: "other" });
    const engine = new PathEngine({ observers: [saver] });
    await engine.start(path, {});
    await engine.next();
    void saver.flush();
    expect((await open(store)).restored).toBe(false);
  });

  it("still opens if the save fails", async () => {
    const store = new MemoryStore();
    const first = await open(store);
    await first.engine.setData("name", "Ada");
    store.save = () => Promise.reject(new Error("offline"));
    void first.saver.flush();
    const second = await open(store);
    expect(second.engine.snapshot()?.data).toEqual({ name: "" });
  });
});
