/**
 * @daltonr/pathwrite-store
 *
 * Persistence adapters and observer utilities for PathEngine state.
 *
 * Stores (implement PathStore):
 *   - HttpStore        — persists to a REST API
 *   - LocalStorageStore — persists to browser localStorage (or any sync key-value adapter)
 *   - AsyncStorageStore — persists to any async key-value store (e.g. AsyncStorage on React Native)
 *
 * Observer utilities:
 *   - persistence      — PathObserver factory; wires any PathStore to an engine's event stream
 *   - restoreOrStart   — convenience factory for the load/restore-or-start pattern
 *
 * Bring your own store:
 *   Implement the PathStore interface (save / load / delete) to use any backend —
 *   MongoDB Atlas SDK, SQLite, MMKV, IndexedDB, or anything else.
 */

import {
  PathEngine,
  assertPath,
  closeUnlistedSubPaths,
  matchesStrategy,
  warnAboutUnlistedSubPaths,
} from "@daltonr/pathwrite-core";
import { NewerStateError, UnusableStateError } from "./errors.js";
import type {
  SerializedPathState,
  PathEvent,
  PathDefinition,
  PathData,
  PathObserver,
  ObserverStrategy,
  PathStore,
} from "@daltonr/pathwrite-core";

// ---------------------------------------------------------------------------
// HttpStore
// ---------------------------------------------------------------------------

export interface HttpStoreOptions {
  /**
   * Base URL for the API. Individual endpoint paths are appended to this.
   * Example: "https://api.example.com" or "/api/wizard"
   */
  baseUrl: string;
  /** Function that builds the save endpoint URL. Default: `${baseUrl}/state/${key}` */
  saveUrl?: (key: string) => string;
  /** Function that builds the load endpoint URL. Default: `${baseUrl}/state/${key}` */
  loadUrl?: (key: string) => string;
  /** Function that builds the delete endpoint URL. Default: `${baseUrl}/state/${key}` */
  deleteUrl?: (key: string) => string;
  /**
   * Custom headers to include in all requests (e.g. auth tokens).
   * Can be a static object or a function that returns headers (sync or async).
   */
  headers?: HeadersInit | (() => HeadersInit | Promise<HeadersInit>);
  /** Custom fetch implementation (useful for testing or SSR). Defaults to global fetch. */
  fetch?: typeof fetch;
  /** Called when a request fails. Can be used for logging or error handling. */
  onError?: (error: Error, operation: "save" | "load" | "delete", key: string) => void;
  /** `credentials` for every request (e.g. `"include"` to send cookies cross-origin). */
  credentials?: RequestCredentials;
  /** An `AbortSignal` that cancels every request when aborted (e.g. on navigation away). */
  signal?: AbortSignal;
  /** Abort any single request that takes longer than this many milliseconds. */
  timeoutMs?: number;
}

/**
 * A browser finishes a `keepalive` request after its page has closed, but it
 * rejects one that takes the bodies in flight, over all of them, past 64 KB.
 */
const KEEPALIVE_LIMIT = 64 * 1024;
let keepaliveBytes = 0;

export class HttpStore implements PathStore {
  private options: Required<
    Omit<HttpStoreOptions, "headers" | "onError" | "credentials" | "signal" | "timeoutMs">
  > &
    Pick<HttpStoreOptions, "headers" | "onError" | "credentials" | "signal" | "timeoutMs">;

  constructor(options: HttpStoreOptions) {
    const baseUrl = options.baseUrl.replace(/\/$/, "");

    this.options = {
      baseUrl,
      saveUrl: options.saveUrl ?? ((key) => `${baseUrl}/state/${encodeURIComponent(key)}`),
      loadUrl: options.loadUrl ?? ((key) => `${baseUrl}/state/${encodeURIComponent(key)}`),
      deleteUrl: options.deleteUrl ?? ((key) => `${baseUrl}/state/${encodeURIComponent(key)}`),
      fetch: options.fetch ?? fetch.bind(globalThis),
      headers: options.headers,
      credentials: options.credentials,
      signal: options.signal,
      timeoutMs: options.timeoutMs,
      onError: options.onError,
    };
  }

  private async getHeaders(): Promise<HeadersInit> {
    if (!this.options.headers) return {};
    if (typeof this.options.headers === "function") {
      return await this.options.headers();
    }
    return this.options.headers;
  }

  /**
   * Merges the request defaults with the user's headers into a `Headers`
   * object. `HeadersInit` may be a plain object, an array of `[name, value]`
   * tuples or a `Headers` instance; spreading the latter two into an object
   * literal yields nothing (a `Headers` instance has no own enumerable
   * properties), which silently dropped auth headers. Going through `Headers`
   * handles every form, and user headers override the defaults as before.
   */
  private async buildHeaders(defaults: Record<string, string>): Promise<Headers> {
    const merged = new Headers(defaults);
    new Headers(await this.getHeaders()).forEach((value: string, name: string) => merged.set(name, value));
    return merged;
  }

  /**
   * Runs one request with the store's `credentials`, the caller's `signal` and
   * the `timeoutMs` budget applied. The timeout and the external signal are
   * combined into one `AbortSignal`; the timer is cleared when the request
   * settles so it never fires afterwards.
   *
   * `handle` deals with the response, and the request has not settled until it
   * has. `fetch()` resolves when the headers arrive, so a body read after this
   * returned would have no time limit, and a stalled server would hang it.
   *
   * A write is made with `keepalive` if it is small enough, so that one made as
   * the user leaves still arrives.
   */
  private async request<T>(
    url: string,
    init: RequestInit & { body?: string },
    handle: (response: Response) => T | Promise<T>
  ): Promise<T> {
    const { credentials, signal, timeoutMs } = this.options;
    let controller: AbortController | null = null;
    let timer: ReturnType<typeof setTimeout> | null = null;
    let detach: (() => void) | null = null;
    const bytes = init.body ? new TextEncoder().encode(init.body).length : 0;
    const keepalive = init.method !== "GET" && keepaliveBytes + bytes <= KEEPALIVE_LIMIT;
    if (keepalive) keepaliveBytes += bytes;
    if (signal || timeoutMs) {
      controller = new AbortController();
      if (signal) {
        if (signal.aborted) controller.abort(signal.reason);
        else {
          const onAbort = () => controller!.abort(signal.reason);
          signal.addEventListener("abort", onAbort, { once: true });
          detach = () => signal.removeEventListener("abort", onAbort);
        }
      }
      if (timeoutMs) {
        timer = setTimeout(
          () => controller!.abort(new Error(`HttpStore: request timed out after ${timeoutMs} ms`)),
          timeoutMs
        );
      }
    }
    try {
      // Mirror fetch(): a request started with an already-aborted signal
      // rejects at once, whatever the fetch implementation does.
      if (controller?.signal.aborted)
        throw controller.signal.reason ?? new Error("HttpStore: request aborted");
      const response = await this.options.fetch(url, {
        ...init,
        ...(keepalive ? { keepalive } : {}),
        ...(credentials ? { credentials } : {}),
        ...(controller ? { signal: controller.signal } : {}),
      });
      return await handle(response);
    } finally {
      if (keepalive) keepaliveBytes -= bytes;
      if (timer) clearTimeout(timer);
      detach?.();
    }
  }

  async save(key: string, state: SerializedPathState): Promise<void> {
    try {
      const url = this.options.saveUrl(key);
      const init = {
        method: "PUT",
        headers: await this.buildHeaders({ "Content-Type": "application/json" }),
        body: JSON.stringify(state),
      };
      await this.request(url, init, assertOk);
    } catch (error) {
      const err = error instanceof Error ? error : new Error(String(error));
      this.options.onError?.(err, "save", key);
      throw err;
    }
  }

  async load(key: string): Promise<SerializedPathState | null> {
    try {
      const url = this.options.loadUrl(key);
      const init = {
        method: "GET",
        headers: await this.buildHeaders({ "Content-Type": "application/json" }),
      };
      const raw = await this.request(url, init, async (response) => {
        if (response.status === 404 || response.status === 204) return "";
        assertOk(response);
        // Read as text so an empty body ("no record") is distinguishable from a
        // corrupt one; `json()` would throw the same SyntaxError for both.
        return typeof response.text === "function" ? response.text() : JSON.stringify(await response.json());
      });
      if (raw.trim() === "") return null; // no record
      let parsed: unknown;
      try {
        parsed = JSON.parse(raw);
      } catch {
        throw new UnusableStateError(`HttpStore.load: the response for "${key}" is not valid JSON.`);
      }
      if (parsed === null) return null; // a JSON `null` body: nothing stored
      assertNotNewer(parsed, key);
      const problem = describeInvalidState(parsed);
      if (problem) {
        throw new UnusableStateError(
          `HttpStore.load: the response for "${key}" is not a SerializedPathState (${problem}).`
        );
      }
      return parsed as SerializedPathState;
    } catch (error) {
      const err = error instanceof Error ? error : new Error(String(error));
      this.options.onError?.(err, "load", key);
      throw err;
    }
  }

  async delete(key: string): Promise<void> {
    try {
      const url = this.options.deleteUrl(key);
      const init = { method: "DELETE", headers: await this.buildHeaders({}) };
      await this.request(url, init, (response) => {
        if (response.status !== 404) assertOk(response);
      });
    } catch (error) {
      const err = error instanceof Error ? error : new Error(String(error));
      this.options.onError?.(err, "delete", key);
      throw err;
    }
  }
}

// ---------------------------------------------------------------------------
// persistence — PathObserver factory
// ---------------------------------------------------------------------------

export interface PersistenceOptions {
  /** The store to persist state to. Any PathStore implementation works. */
  store: PathStore;
  /** Storage key that identifies this path's saved state. */
  key: string;
  /** When to automatically save. Defaults to `"onNext"`. */
  strategy?: ObserverStrategy;
  /**
   * What a top-level `cancel()` does to the saved record. Defaults to
   * `"discard"`.
   *
   * - `"discard"`: delete it, so the next session starts fresh rather than
   *   resuming a path the user threw away. Nothing is saved again until a
   *   new path starts.
   * - `"keep"`: leave it, so the next session resumes where the user left
   *   off. Use when Cancel means "close for now".
   *
   * Cancelling a sub-path returns to its parent and never deletes anything.
   * Under `"onComplete"` there is no resumable record to discard, so a cancel
   * leaves an earlier audit record in place.
   */
  cancelBehaviour?: "discard" | "keep";
  /**
   * Debounce window in milliseconds. When > 0, rapid events are collapsed into
   * a single save after the window expires. Only useful with `"onEveryChange"`.
   * Defaults to 0 (no debouncing).
   */
  debounceMs?: number;
  /** Called after every successful save. */
  onSaveSuccess?: () => void;
  /** Called when a save fails. The engine continues regardless. */
  onSaveError?: (error: Error) => void;
}

/**
 * The observer returned by `persistence()`: a `PathObserver` with two extra
 * methods for host components and page-unload handlers.
 */
export interface PersistenceObserver extends PathObserver {
  /**
   * Save now. Cancels a pending debounce window, writes the engine's current
   * state if anything changed since the last save (or if the strategy is
   * `"manual"`), and resolves once every queued store operation has landed.
   * Under `"onComplete"` it writes nothing: that strategy keeps an audit
   * record of the finished path, not a resumable one.
   * Call it when the page is hidden (`visibilitychange`) or before a host
   * component unmounts. Resolves immediately when no engine has been seen yet.
   */
  flush(): Promise<void>;
  /**
   * Stop persisting. Cancels a pending debounce window and ignores every
   * later event, so a timer never outlives the host component. Does not wait
   * for in-flight saves; call `flush()` first if you need them.
   */
  dispose(): void;
}

/**
 * Returns a `PathObserver` that automatically persists engine state to the
 * provided store based on the chosen strategy.
 *
 * Works with any PathStore — HttpStore, LocalStorageStore, AsyncStorageStore,
 * or a custom implementation.
 *
 * ```typescript
 * const store = new LocalStorageStore();
 * const engine = new PathEngine({
 *   observers: [
 *     persistence({ store, key: "user:123:onboarding", strategy: "onNext" }),
 *   ],
 * });
 * ```
 */
export function persistence(options: PersistenceOptions): PersistenceObserver {
  const strategy = options.strategy ?? "onNext";
  const debounceMs = options.debounceMs ?? 0;
  const cancelBehaviour = options.cancelBehaviour ?? "discard";

  let saveTimer: ReturnType<typeof setTimeout> | null = null;

  // All store operations for this key run one at a time, in the order they
  // were requested, whatever the store's own latency. Two things depend on it:
  //
  // - A save requested while one is on the wire must run *after* it, with the
  //   engine's state as it is then; the in-flight save carries older state and
  //   exports happen when a save starts. Several such requests collapse into a
  //   single follow-up (`saveQueued`).
  // - The delete issued on completion must land before any save of the next
  //   session. With `completionBehaviour: "reset"` the engine restarts (and
  //   saves) immediately after emitting `completed`; an unserialised DELETE
  //   that finished after that PUT wiped the new session.
  let queue: Promise<void> = Promise.resolve();
  let saveQueued = false;
  // For flush(): the engine the observer is attached to, whether the engine
  // has changed since the last export, and whether dispose() has been called.
  let lastEngine: PathEngine | null = null;
  let changedSinceSave = false;
  let disposed = false;
  // Latched when the path completes and its record is deleted. Anything still
  // in flight at that moment must not write it back: a pending debounce timer,
  // or a flush() from a beforeunload handler, would re-create the record of a
  // finished path. That leaves whatever the user typed in storage indefinitely
  // and offers a resume into a path whose onComplete has already run. Cleared
  // when a new path starts, so completionBehaviour "reset" persists again.
  let finished = false;
  // The run last seen, which is the finished one while `finished` is set. A
  // restart is announced over the old path, with cause "start", before the new
  // path replaces it. Only a different run means that a new path is in place.
  let lastRunId: number | null = null;
  // Bumped on every completion and every discard. A save waits in the queue
  // tagged with the session it was requested in, and one requested before a
  // completion or a discard never runs after it. With the path finished it
  // would write the finished path again after `completed`. And when a new
  // path starts at once (completionBehaviour "reset", or "Start over" after a
  // cancel), it would export the new session ahead of the delete and mark it
  // saved; the delete then wiped it, and nothing wrote it again.
  let session = 0;

  let operations = 0; // queued or running

  /**
   * Runs `op` after every previously queued operation, whether they succeeded
   * or not. With `atOnce`, and nothing queued, it starts before this returns.
   */
  const enqueue = (op: () => Promise<void>, atOnce = false): Promise<void> => {
    queue = atOnce && operations === 0 ? op() : queue.then(op, op);
    operations++;
    const finish = () => void operations--;
    queue.then(finish, finish);
    trackWrite(options.store, options.key, queue);
    return queue;
  };

  const performSave = (engine: PathEngine, atOnce = false): Promise<void> => {
    // A save is already waiting its turn; when it runs it exports the state
    // current at that moment, so this request is covered by it.
    if (finished) return queue;
    if (saveQueued) return queue;
    saveQueued = true;
    const requestedIn = session;
    return enqueue(async () => {
      if (requestedIn !== session) return; // requested before a completion or discard
      saveQueued = false;
      changedSinceSave = false;
      const state = engine.exportState();
      if (!state) return;
      try {
        await options.store.save(options.key, state);
        options.onSaveSuccess?.();
      } catch (error) {
        // A failed save is not a save: what it carried is still unsaved, so
        // the next flush() (or strategy event) writes it again. Clearing the
        // flag for good left the store a step behind the engine after a 503,
        // and the flush() an app runs on beforeunload wrote nothing.
        changedSinceSave = true;
        const err = error instanceof Error ? error : new Error(String(error));
        options.onSaveError?.(err);
      }
    }, atOnce);
  };

  const performDelete = (event: Extract<PathEvent, { type: "completed" }>): Promise<void> =>
    enqueue(async () => {
      try {
        await options.store.delete(options.key);
        return;
      } catch (err) {
        console.warn("[pathwrite] Failed to delete saved state after completion:", err);
      }
      // The DELETE did not land, so the last record written before completion
      // is still there — for every strategy but "onComplete" that record sits
      // on the final step with status "idle". Restoring it would drop the user
      // back onto that step, where pressing Next runs onComplete a second time
      // and submits twice. Overwrite it with a tombstone instead: it is a valid
      // SerializedPathState marked "completed", which restoreOrStart refuses to
      // resume. Best effort; if this fails too there is nothing further to try.
      //
      // It holds none of the user's data: the delete exists so a finished
      // path's data does not stay in storage, and restoreOrStart never reads
      // a completed record's data. Only what makes it a valid record is kept.
      try {
        const tombstone: SerializedPathState = {
          version: 2,
          pathId: event.pathId,
          currentStepId: "",
          earlierStepIds: [],
          visitedStepIds: [],
          pathStack: [],
          data: {},
          _status: "completed",
        };
        await options.store.save(options.key, tombstone);
      } catch (err) {
        console.warn("[pathwrite] Failed to mark saved state completed after a failed delete:", err);
      }
    });

  // A top-level cancel under "discard". No tombstone if the delete fails, as
  // there is after a completion: resuming a cancelled path submits nothing.
  const performDiscard = (): Promise<void> =>
    enqueue(async () => {
      try {
        await options.store.delete(options.key);
      } catch (err) {
        console.warn("[pathwrite] Failed to delete saved state after cancel:", err);
      }
    });

  const scheduleSave = (engine: PathEngine): void => {
    if (debounceMs > 0) {
      if (saveTimer) clearTimeout(saveTimer);
      saveTimer = setTimeout(() => {
        saveTimer = null;
        performSave(engine);
      }, debounceMs);
    } else {
      performSave(engine);
    }
  };

  const observer = ((event: PathEvent, engine: PathEngine): void => {
    if (disposed) return;
    lastEngine = engine;
    if (event.type === "stateChanged") {
      changedSinceSave = true;
      if (event.snapshot.runId !== lastRunId) finished = false;
      lastRunId = event.snapshot.runId;
    }

    if (strategy === "onComplete") {
      if (event.type === "completed") {
        // An audit record of the finished path. It is a valid
        // SerializedPathState (so nothing that loads it can crash) and is
        // marked "completed" so restoreOrStart knows to start fresh rather
        // than resume it. The engine still holds the finished path for
        // "stayOnFinal" / "reset"; for "dismiss" it is already gone, so the
        // record is synthesised from the event.
        //
        // It is the only write this strategy makes: flush() saves nothing
        // mid-path. It goes through the queue so that flush() can wait for it
        // to land.
        const exported = engine.exportState();
        const finalState: SerializedPathState = {
          ...(exported ?? {
            version: 2 as const,
            pathId: event.pathId,
            currentStepId: "",
            earlierStepIds: [],
            visitedStepIds: [],
            pathStack: [],
          }),
          data: event.data,
          _status: "completed",
        };
        enqueue(async () => {
          try {
            await options.store.save(options.key, finalState);
            options.onSaveSuccess?.();
          } catch (error) {
            const err = error instanceof Error ? error : new Error(String(error));
            options.onSaveError?.(err);
          }
        });
      }
      return;
    }

    if (event.type === "completed") {
      // Disarm before deleting: a debounce armed by the last keystroke would
      // otherwise fire after the DELETE and resurrect the record.
      if (saveTimer) {
        clearTimeout(saveTimer);
        saveTimer = null;
      }
      changedSinceSave = false;
      finished = true;
      session++;
      saveQueued = false;
      performDelete(event);
      return;
    }

    if (event.type === "cancelled" && cancelBehaviour === "discard") {
      // No latch is needed: after a top-level cancel the engine holds no
      // path, so a debounce that fires or a flush() exports nothing and writes
      // nothing. The queue needs telling, though, in case a new path starts
      // before the saves already waiting have run ("Start over"):
      //
      // - A save requested before the cancel must not run (`session`). It
      //   would export the new session ahead of this delete and mark it saved,
      //   the delete would wipe it, and the next flush() would see nothing to
      //   write.
      // - The new session's save request must queue behind this delete, not
      //   fold into a save waiting ahead of it (`saveQueued`).
      session++;
      saveQueued = false;
      performDiscard();
      return;
    }

    if (matchesStrategy(strategy, event)) scheduleSave(engine);
  }) as PersistenceObserver;

  observer.flush = async (): Promise<void> => {
    if (saveTimer) {
      clearTimeout(saveTimer);
      saveTimer = null;
      changedSinceSave = true; // the debounced save never ran
    }
    // "onComplete" keeps an audit record, not a resumable one, so flush()
    // writes nothing mid-path: it only waits for queued writes. A mid-path
    // save would be a record the next session resumes, and if the audit
    // write then failed, that session would resume the finished path and
    // run onComplete a second time.
    if (strategy === "onComplete") return queue;
    if (lastEngine && !disposed && !finished && (changedSinceSave || strategy === "manual")) {
      // At once, so that a store that writes synchronously, as localStorage
      // does, holds the state by the time flush() returns its promise. A page
      // can close and its successor open without a tick in between.
      void performSave(lastEngine, true);
    }
    await queue;
  };

  observer.dispose = (): void => {
    disposed = true;
    if (saveTimer) {
      clearTimeout(saveTimer);
      saveTimer = null;
    }
  };

  return observer;
}

/**
 * Writes that have not landed yet, by store and key, for `restoreOrStart()` to
 * wait for. A page that opens as another closes would otherwise read the record
 * from before the last page's final save, and then save over it.
 */
const unfinishedWrites = new WeakMap<PathStore, Map<string, Promise<unknown>>>();

function trackWrite(store: PathStore, key: string, write: Promise<void>): void {
  const writes = unfinishedWrites.get(store) ?? new Map<string, Promise<unknown>>();
  unfinishedWrites.set(store, writes);
  // Two observers can be writing to one key: the page that is closing, and the next.
  const all = Promise.allSettled([writes.get(key), write]).then(() => {
    if (writes.get(key) === all) writes.delete(key);
  });
  writes.set(key, all);
}

function toError(error: unknown): Error {
  return error instanceof Error ? error : new Error(String(error));
}

function assertOk(response: Response): void {
  if (!response.ok) throw new Error(`HTTP ${response.status}: ${response.statusText}`);
}

/** Throws if `state` was written by a later version of Pathwrite, which this one cannot read. */
function assertNotNewer(state: unknown, key: string): void {
  const version = (state as { version?: unknown } | null)?.version;
  if (typeof version === "number" && version > 2)
    throw new NewerStateError(
      `The state saved for "${key}" has version ${version}, which this version of Pathwrite cannot read.`
    );
}

/**
 * Returns a short description of why `value` is not a usable
 * `SerializedPathState`, or `null` when it is. Only the shape `fromState()`
 * dereferences is checked; the engine validates the rest.
 */
function describeInvalidState(value: unknown): string | null {
  if (!value || typeof value !== "object") return "not an object";
  const v = value as Record<string, unknown>;
  if (v.version !== 2) return `unsupported version ${String(v.version)}`;
  if (typeof v.pathId !== "string") return "missing pathId";
  if (typeof v.currentStepId !== "string") return "missing currentStepId";
  if (!v.data || typeof v.data !== "object") return "missing data";
  if (!Array.isArray(v.visitedStepIds)) return "missing visitedStepIds";
  if (!Array.isArray(v.pathStack)) return "missing pathStack";
  return null;
}

// ---------------------------------------------------------------------------
// restoreOrStart — convenience factory
// ---------------------------------------------------------------------------

/** What to do when the store could not be read. See `RestoreOrStartOptions.onLoadFailed`. */
export type LoadFailedAnswer = "retry" | "startFresh";

export interface RestoreOrStartOptions<TData extends PathData = PathData> {
  /** The store to load saved state from. Any PathStore implementation works. */
  store: PathStore;
  /** Storage key that identifies this path's saved state. */
  key: string;
  /** Path definition to start when no saved state exists. */
  path: PathDefinition<TData>;
  /**
   * Sub-paths that may appear in saved state, by id. Not needed for those that
   * `path` lists in `subPaths`, at any depth.
   */
  pathDefinitions?: Record<string, PathDefinition>;
  /** Initial data for a fresh (non-restored) start. Defaults to `{}`. */
  initialData?: Partial<TData>;
  /**
   * Observers to wire on the engine before the first event fires.
   * Build these explicitly — e.g. `persistence({ store, key })` — and
   * pass them here. `restoreOrStart` does not create any observers itself.
   */
  observers?: PathObserver<TData>[];
  /**
   * Called when saved state was read but cannot be used — it is corrupt, or
   * `path` has been renamed. The bad record is deleted (best effort) and the
   * path starts fresh; without this callback the error is logged with
   * `console.warn`. When the store could not be read at all, `onLoadFailed` is
   * called instead.
   *
   * Not called for an open sub-path that can no longer be found. The path is
   * restored at the step that opened it, with a `console.warn`.
   */
  onRestoreError?: (error: Error) => void;
  /**
   * Called when the store could not be read (a network error, a 503, an expired
   * token), so there is no telling whether the user has saved progress. Also
   * called, with a `NewerStateError`, when the progress was saved by a newer
   * version of Pathwrite than this one. Nothing starts until it answers, so it
   * can ask the user:
   *
   * - `"retry"`: load again. Called again if that fails too, so wait a moment
   *   first if you answer without asking anyone.
   * - `"startFresh"`: start a new path. Saving works as usual, so **progress
   *   saved earlier under this key is lost**. Tell the user first.
   *
   * Without this callback, `restoreOrStart()` rejects with the error and
   * whatever is stored is left alone. If the callback throws, `restoreOrStart()`
   * rejects with what it threw.
   */
  onLoadFailed?: (error: Error) => LoadFailedAnswer | Promise<LoadFailedAnswer>;
}

/**
 * Handles the load/restore-or-start pattern in a single call.
 *
 * Tries to load saved state from the store. If found, restores the engine
 * to the saved position. If not found, starts a fresh path. If the store could
 * not be read, asks `onLoadFailed`, or rejects when there is none: a path
 * started without asking would save over progress the user may have.
 *
 * ```typescript
 * const store = new AsyncStorageStore({ storage: AsyncStorage });
 * const key = "user:123:onboarding";
 *
 * const { engine, restored } = await restoreOrStart({
 *   store,
 *   key,
 *   path: onboardingWizard,
 *   initialData: { name: "", email: "" },
 *   observers: [
 *     persistence({ store, key, strategy: "onNext" }),
 *   ],
 * });
 * ```
 */
export async function restoreOrStart<TData extends PathData = PathData>(
  options: RestoreOrStartOptions<TData>
): Promise<{ engine: PathEngine<TData>; restored: boolean }> {
  // Before the store is read: a mistake in the definition says nothing about
  // the saved record, which must not be dropped because of it.
  assertPath(options.path);
  const pathDefs = { [options.path.id]: options.path, ...options.pathDefinitions };
  const observers: PathObserver<TData>[] = [
    ...(options.observers ?? []),
    // What is entered in an unlisted sub-path is lost if the user leaves it open.
    (event, engine) => {
      if (event.type !== "stateChanged" || event.cause !== "start" || event.snapshot.nestingLevel === 0)
        return;
      const state = engine.exportState();
      if (state) warnAboutUnlistedSubPaths(state, pathDefs);
    },
  ];
  // A store is attached in both branches, so snapshot.hasPersistence says so.
  const engineOptions = { observers, hasPersistence: true };

  // A record that was read and is no good must never block the app: nothing
  // will ever make it loadable, so the user would be stuck until storage was
  // cleared by hand. It is reported and dropped, and the path starts fresh.
  const discardUnusable = async (error: unknown) => {
    const err = toError(error);
    if (options.onRestoreError) options.onRestoreError(err);
    else console.warn(`[pathwrite] Saved state is unusable for "${options.key}"; starting fresh.`, err);
    await options.store.delete(options.key).catch(() => {
      /* best effort */
    });
  };

  await unfinishedWrites.get(options.store)?.get(options.key);

  let saved: SerializedPathState | null = null;
  for (;;) {
    try {
      const loaded = await options.store.load(options.key);
      assertNotNewer(loaded, options.key);
      saved = loaded;
      break;
    } catch (error) {
      // A SyntaxError is accepted alongside UnusableStateError: a custom store
      // that simply lets JSON.parse throw (which is what the built-in stores did
      // before UnusableStateError existed) is reporting a parse failure, not an
      // unreachable backend.
      if (error instanceof UnusableStateError || error instanceof SyntaxError) {
        await discardUnusable(error);
        break;
      }
      // The record could not be read. That says nothing about whether there is
      // one: a 503 during a deploy, an expired token, a dropped mobile
      // connection and an abort all land here. (Or it is from a newer version,
      // so there is one, and it is good.) A path started now would save
      // over it as soon as the store was back, so only the app may decide to.
      // Any other answer, such as a forgotten return, is not a yes.
      const err = toError(error);
      const answer = await options.onLoadFailed?.(err);
      if (answer === "startFresh") break;
      if (answer !== "retry") throw err;
    }
  }

  if (saved !== null) {
    // A finished path is never resumed. The "onComplete" strategy leaves its
    // audit record in place, and a state saved with status "completed" by any
    // other strategy is one whose completion-time delete never landed. Either
    // way the user starts fresh; the record is left for the app to deal with.
    const isFinished = saved._status === "completed";

    if (!isFinished) {
      try {
        const state = closeUnlistedSubPaths(saved, pathDefs);
        const engine = PathEngine.fromState<TData>(state, pathDefs, engineOptions);
        return { engine, restored: true };
      } catch (error) {
        // An unknown root path (it was renamed), or a malformed shape.
        await discardUnusable(error);
      }
    }
  }

  const engine = new PathEngine<TData>(engineOptions);
  await engine.start(options.path, options.initialData);
  return { engine, restored: false };
}

// Re-export core types and utilities for convenience
export { matchesStrategy } from "@daltonr/pathwrite-core";
export type {
  PathData,
  PathDefinition,
  PathEvent,
  PathObserver,
  PathEngineOptions,
  PathSnapshot,
  PathStep,
  PathStepContext,
  SerializedPathState,
  ObserverStrategy,
  PathStore,
} from "@daltonr/pathwrite-core";

export { NewerStateError, UnusableStateError } from "./errors.js";
export { LocalStorageStore } from "./local-store.js";
export type { LocalStorageStoreOptions, StorageAdapter } from "./local-store.js";

export { AsyncStorageStore } from "./async-store.js";
export type { AsyncStorageStoreOptions, AsyncStorageAdapter } from "./async-store.js";
