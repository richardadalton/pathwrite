import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import fc from "fast-check";
import { PathEngine } from "@daltonr/pathwrite-core";
import type { PathDefinition, PathStore, SerializedPathState } from "@daltonr/pathwrite-core";
import { AsyncStorageStore, HttpStore, LocalStorageStore, persistence, restoreOrStart } from "../src/index";
import { captureExpectedConsole } from "#test-utils/console";
import { propertyRuns } from "#test-utils/parity";
import { arbRun, emptyReached, MemoryStore, runCase } from "./persistence-harness";
import type { Target } from "./persistence-harness";

// Failing completion deletes are reported with console.warn, and the generated
// runs fail them on purpose. Expected here; anything else still fails.
beforeEach(() => {
  captureExpectedConsole([
    "Failed to delete saved state after completion",
    "Failed to mark saved state completed after a failed delete",
    "Failed to delete saved state after cancel",
    // The generated paths may have an async guard; the engine says so once.
    "Async guard detected",
  ]);
});

/**
 * Properties of persistence, generated over strategy x debounce x completion
 * behaviour x command sequence x store latency and faults
 * (docs/proposals/store-properties.md). Each run is checked for:
 *
 * - P1. One store operation at a time, for a key.
 * - P2. Saves land in order: none carries older state than the one before.
 * - P3. What the engine settled on is stored at rest: after flush(), exactly;
 *       without it, at least as recent as the last event the strategy saves on.
 * - P4. A finished path stays finished: nothing resumable is written after
 *       completion, and the next session neither resumes it nor submits again.
 * - P5. A load that failed without reading the record never deletes it.
 *
 * The fixed scenarios further down came first, as invariants driven by one
 * scenario each, and stay as readable examples.
 */
describe("persistence properties over generated runs", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("P1-P5 hold over the probe store", async () => {
    const reached = emptyReached();
    await fc.assert(
      fc.asyncProperty(arbRun, async (run) => {
        const inner = new MemoryStore();
        const violations = await runCase(
          run,
          { inner, peek: async () => inner.records.get("k") ?? null },
          reached
        );
        if (violations.length) throw new Error(violations.slice(0, 5).join("\n"));
      }),
      // 2000, not the 500 D6 proposed: two planted defects (the finished
      // latch never set, and a save queued before completion still running)
      // were caught in 3 of 5 runs at 500 and 5 of 5 at 2000, which takes
      // about a second.
      { numRuns: propertyRuns(2000) }
    );
    // A property that never reaches the state it is about verifies nothing.
    for (const [name, count] of Object.entries(reached))
      expect(count, `no generated run reached: ${name}`).toBeGreaterThan(0);
  }, 120_000);

  // The probe stands in for any store. These check the built-in ones keep the
  // contract it assumes (D2): each round-trips state exactly, and its own
  // load failures are told apart (a fault in its backend leaves the record;
  // a stored value that is not JSON may be cleared).
  it.each([
    ["LocalStorageStore", localStorageTarget],
    ["AsyncStorageStore", asyncStorageTarget],
    ["HttpStore", httpTarget],
  ] as const)(
    "P1-P5 hold over %s",
    async (_name, makeTarget) => {
      const reached = emptyReached();
      await fc.assert(
        fc.asyncProperty(arbRun, async (run) => {
          const violations = await runCase(run, makeTarget(), reached);
          if (violations.length) throw new Error(violations.slice(0, 5).join("\n"));
        }),
        { numRuns: propertyRuns(200) }
      );
      expect(reached.completions, "no generated run reached a completion").toBeGreaterThan(0);
      expect(reached.transientLoads, "no generated run reached a transient load fault").toBeGreaterThan(0);
    },
    120_000
  );
});

/** One stored record in a string backend, as the built-in stores keep it. */
function peekOnly(backend: Map<string, string>) {
  return async () => {
    const raw = [...backend.values()][0];
    return raw === undefined ? null : (JSON.parse(raw) as SerializedPathState);
  };
}

function corrupt(backend: Map<string, string>) {
  for (const k of backend.keys()) backend.set(k, "{not json");
}

function localStorageTarget(): Target {
  const backend = new Map<string, string>();
  let unavailable = false;
  const inner = new LocalStorageStore({
    storage: {
      getItem: (k) => {
        if (unavailable) throw new Error("SecurityError: The operation is insecure.");
        return backend.get(k) ?? null;
      },
      setItem: (k, v) => void backend.set(k, v),
      removeItem: (k) => void backend.delete(k),
    },
  });
  return {
    inner,
    peek: peekOnly(backend),
    breakLoad: (kind) => (kind === "transient" ? (unavailable = true) : corrupt(backend)),
  };
}

function asyncStorageTarget(): Target {
  const backend = new Map<string, string>();
  let unavailable = false;
  const inner = new AsyncStorageStore({
    storage: {
      getItem: async (k) => {
        if (unavailable) throw new Error("AsyncStorage: database is locked");
        return backend.get(k) ?? null;
      },
      setItem: async (k, v) => void backend.set(k, v),
      removeItem: async (k) => void backend.delete(k),
    },
  });
  return {
    inner,
    peek: peekOnly(backend),
    breakLoad: (kind) => (kind === "transient" ? (unavailable = true) : corrupt(backend)),
  };
}

/** HttpStore over a fake server holding one string body per URL. */
function httpTarget(): Target {
  const backend = new Map<string, string>();
  let unavailable = false;
  const fakeFetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const method = init?.method ?? "GET";
    if (method === "PUT") {
      backend.set(url, String(init?.body));
      return new Response(null, { status: 204 });
    }
    if (method === "DELETE") {
      const had = backend.delete(url);
      return new Response(null, { status: had ? 200 : 404 });
    }
    if (unavailable) return new Response(null, { status: 503, statusText: "Service Unavailable" });
    const body = backend.get(url);
    return body === undefined ? new Response(null, { status: 404 }) : new Response(body, { status: 200 });
  }) as typeof fetch;
  const inner = new HttpStore({ baseUrl: "https://api.example.test", fetch: fakeFetch });
  return {
    inner,
    peek: peekOnly(backend),
    breakLoad: (kind) => (kind === "transient" ? (unavailable = true) : corrupt(backend)),
  };
}

/*
 * This package had no property or invariant tests. Its existing suite is
 * example-based, and in at least one case an example encoded a defect as
 * correct: the test for a failing `load` asserts that the record is deleted,
 * which is right for a corrupt record and destroys a user's progress when the
 * store was merely unreachable.
 *
 * These state the guarantees a persistence layer owes its user. The strongest
 * one is negative: saved work is not thrown away because of a transient fault.
 */

const path: PathDefinition = { id: "p", steps: [{ id: "a" }, { id: "b" }, { id: "c" }] };

/** In-memory store with controllable faults, recording every operation. */
class ProbeStore implements PathStore {
  records = new Map<string, SerializedPathState>();
  ops: string[] = [];
  failLoad: Error | null = null;
  failDelete: Error | null = null;
  saveDelayMs = 0;

  async save(key: string, state: SerializedPathState): Promise<void> {
    if (this.saveDelayMs) await new Promise((r) => setTimeout(r, this.saveDelayMs));
    this.ops.push(`save:${state.currentStepIndex}`);
    this.records.set(key, state);
  }
  async load(key: string): Promise<SerializedPathState | null> {
    this.ops.push("load");
    if (this.failLoad) throw this.failLoad;
    return this.records.get(key) ?? null;
  }
  async delete(key: string): Promise<void> {
    this.ops.push("delete");
    if (this.failDelete) throw this.failDelete;
    this.records.delete(key);
  }
}

/** Seeds a store with a genuine record saved at step index 1. */
async function seed(store: ProbeStore, key: string) {
  const engine = new PathEngine();
  await engine.start(path, {});
  await engine.next();
  await store.save(key, engine.exportState()!);
  store.ops = [];
  return store.records.get(key)!;
}

describe("invariant: saved work survives a transient fault", () => {
  // A 503 during a deploy, an expired token, a dropped mobile connection. None
  // of these say anything about whether the stored record is any good, so none
  // of them may destroy it.
  it("a record is never deleted when the store merely failed to respond", async () => {
    const transient = [
      Object.assign(new Error("HTTP 503: Service Unavailable"), { name: "Error" }),
      Object.assign(new Error("HTTP 401: Unauthorized"), { name: "Error" }),
      Object.assign(new Error("fetch failed"), { name: "TypeError" }),
      Object.assign(new Error("The operation was aborted"), { name: "AbortError" }),
    ];

    for (const err of transient) {
      const store = new ProbeStore();
      const saved = await seed(store, "k");
      store.failLoad = err;

      await expect(restoreOrStart({ store, key: "k", path })).rejects.toBe(err);

      expect(store.records.get("k"), `record was destroyed after a transient "${err.message}"`).toEqual(
        saved
      );
      expect(store.ops, `delete was issued after a transient "${err.message}"`).not.toContain("delete");
    }
  });

  // The load leaves the record alone, but so must everything after it. The
  // test above attaches no observer, which is how this was missed: a path
  // started in place of the unread one saved over it under the same key.
  it.each(["onNext", "onEveryChange"] as const)(
    "nothing is saved over a record that could not be read until the app says so (%s)",
    async (strategy) => {
      const store = new ProbeStore();
      const saved = await seed(store, "k");
      store.failLoad = new Error("HTTP 503: Service Unavailable");
      const observer = persistence({ store, key: "k", strategy });
      let answer!: (a: "startFresh") => void;

      const starting = restoreOrStart({
        store,
        key: "k",
        path,
        observers: [observer],
        onLoadFailed: () => new Promise((resolve) => (answer = resolve)),
      });
      await vi.waitFor(() => expect(answer).toBeDefined());
      store.failLoad = null; // a brief outage: the store answers again
      await observer.flush();
      expect(store.records.get("k"), "overwritten while the user was being asked").toEqual(saved);

      answer("startFresh");
      const { engine, restored } = await starting;
      expect(restored).toBe(false);
      await engine.next();
      await engine.setData("name", "new");
      await observer.flush();
      expect(store.records.get("k")?.data, "the fresh path is saved as usual").toEqual({ name: "new" });
    }
  );

  // The counterpart: a record that was read and is genuinely unusable may be
  // cleared, otherwise the app can never start again.
  it("a record that was read and is unusable may still be dropped", async () => {
    const store = new ProbeStore();
    await seed(store, "k");
    store.records.set("k", { ...store.records.get("k")!, version: 999 } as unknown as SerializedPathState);

    const r = await restoreOrStart({ store, key: "k", path, onRestoreError: () => {} });

    expect(r.restored).toBe(false);
    expect(store.records.has("k")).toBe(false);
  });
});

describe("invariant: a completed path leaves nothing behind", () => {
  // The record holds whatever the user typed. Once the path is finished it must
  // not linger, and nothing queued earlier may write it back.
  it("no write lands after completion, even with a debounce in flight", async () => {
    vi.useFakeTimers();
    try {
      const store = new ProbeStore();
      const engine = new PathEngine({
        observers: [persistence({ store, key: "k", strategy: "onEveryChange", debounceMs: 50 })],
      });
      await engine.start(path, {});
      await engine.next();
      await engine.next();
      await engine.setData("typed", "secret"); // arms the debounce timer
      await engine.next(); // completes the path

      await vi.advanceTimersByTimeAsync(500);

      expect(store.records.has("k"), "the record was written back after completion").toBe(false);
    } finally {
      vi.useRealTimers();
    }
  });

  it("flush() after completion does not resurrect the record", async () => {
    const store = new ProbeStore();
    const observer = persistence({ store, key: "k", strategy: "onNext" });
    const engine = new PathEngine({ observers: [observer] });
    await engine.start(path, {});
    await engine.next();
    await engine.next();
    await engine.next(); // completes

    await observer.flush?.();

    expect(store.records.has("k"), "flush() re-created a completed path's record").toBe(false);
  });
});

describe("invariant: a finished path is never resumed", () => {
  // If the completion delete fails there is still a record on the server. What
  // must not happen is a returning user being dropped back on the final step,
  // where pressing Next runs onComplete a second time and submits twice.
  it("a failed completion delete does not resume the user into a second submit", async () => {
    const store = new ProbeStore();
    let completions = 0;
    const submitting: PathDefinition = {
      ...path,
      onComplete: () => {
        completions++;
      },
    };

    const observer = persistence({ store, key: "k", strategy: "onNext" });
    const engine = new PathEngine({ observers: [observer] });
    await engine.start(submitting, {});
    await engine.next();
    await engine.next();
    store.failDelete = new Error("HTTP 500");
    await engine.next(); // completes; the delete fails
    await observer.flush?.();

    expect(completions).toBe(1);

    // A record survived. Restoring from it must not put the user back inside a
    // path that has already run onComplete.
    if (store.records.has("k")) {
      const r = await restoreOrStart({
        store,
        key: "k",
        path: submitting,
        onRestoreError: () => {},
      });
      if (r.restored) {
        await r.engine.next();
        expect(completions, "onComplete ran twice after a failed completion delete").toBe(1);
      }
    }
  });
});
