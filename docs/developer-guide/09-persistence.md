# Chapter 9: Persistence

Most multi-step flows are not completed in a single sitting. A loan application interrupted by a phone call, an onboarding flow closed on a laptop and resumed on a phone, a configuration flow where the user needs to fetch information before answering step four — all of these require the engine to remember where the user was and what they had entered. Pathwrite handles this through a persistence layer that is deliberately decoupled from the engine itself. The engine knows how to run a path; persistence is a separate concern, wired in by the application.

---

## The observer pattern

The engine emits a `PathEvent` for every state transition — navigation, data changes, completion, sub-path boundaries, and more. A persistence observer is a function that receives those events and decides when to write to storage. The engine has no knowledge of storage: it does not know whether its state is being saved to a database, a browser, a mobile device, or nowhere at all.

The `persistence()` function from `@daltonr/pathwrite-store` is a factory that returns a `PathObserver` configured with a store, a key, and a save strategy. Pass it to `PathEngine` via the `observers` option and it runs for the engine's entire lifetime.

```typescript
import { PathEngine } from "@daltonr/pathwrite-core";
import { LocalStorageStore, persistence } from "@daltonr/pathwrite-store";

const store = new LocalStorageStore();

const engine = new PathEngine({
  observers: [
    persistence({ store, key: "user:123:onboarding", strategy: "onNext" }),
  ],
});

await engine.start(onboardingPath, { name: "", email: "" });
```

Observers are registered before the first event fires, so persistence sees every event from the initial `stateChanged` emitted by `start()`.

Multiple observers are supported and run independently. Each receives the same events in registration order. This makes it straightforward to combine persistence with logging or analytics:

```typescript
const engine = new PathEngine({
  observers: [
    persistence({ store, key: "user:123:onboarding" }),
    (event) => analytics.track(`path.${event.type}`),
  ],
});
```

---

## Save strategies

The `strategy` option answers the question: "on which event should I write to the store?" Choosing the right strategy is a balance between how many network calls you are willing to make and how much work the user might lose in the event of a crash.

### `"onNext"` — the default

```typescript
persistence({ store, key: "user:123:onboarding" })
// strategy defaults to "onNext"
```

Saves once, after `next()` has successfully navigated to a new step, and whenever a sub-path returns to its parent (on completion or cancel) so the saved position never points inside a finished sub-flow. Data typed within a step is *not* saved until the user clicks Next. This is the right default for most forms: one save per step, no flooding the API, and the risk — data entered on the current step but not yet submitted — is limited to the current screen's worth of work.

### `"onEveryChange"`

```typescript
persistence({
  store,
  key: "user:123:onboarding",
  strategy: "onEveryChange",
  debounceMs: 500,
})
```

Saves on every `setData` call and on every navigation. Without `debounceMs`, five keystrokes produce five saves before the user even clicks Next. That is rarely what you want. Adding `debounceMs: 500` collapses rapid events into a single save after the user pauses for half a second — dramatically reducing the call count while still providing crash protection for mid-step data. Use this strategy when users are filling in long, text-heavy forms where losing the current step's work would be genuinely painful.

### `"onSubPathComplete"`

```typescript
persistence({ store, key: "user:123:onboarding", strategy: "onSubPathComplete" })
```

Saves when a sub-path finishes and the parent path resumes. This is the natural checkpoint for paths structured as a series of sub-flows: save at the end of each sub-flow rather than on every step. It produces fewer saves than `"onNext"` and maps cleanly to the meaningful milestones in the workflow.

### `"onComplete"`

```typescript
persistence({ store, key: "user:123:onboarding", strategy: "onComplete" })
```

Saves a single record when the path completes — nothing mid-flow. Use this when you only want to capture the final submitted state for audit purposes, not to enable resumption. Unlike every other strategy, `"onComplete"` does *not* delete the record after saving, since the record is the point. The record is a normal `SerializedPathState` with `_status: "completed"` and the final `data`; `restoreOrStart` recognises it and starts fresh rather than resuming a finished path. Ordering matters: the record is written on the `completed` event, which the engine emits only after `PathDefinition.onComplete` has resolved — so if `onComplete` throws, the path is in the error state and nothing is saved until a `retry()` succeeds. `flush()` writes nothing mid-path under this strategy either: a mid-path record could be resumed, and if the audit write then failed, the next session would resume the finished path and run `onComplete` a second time. If the audit write fails, the app hears about it through `onSaveError`, and the next session starts fresh. Treat the audit record as a convenience, not as the system of record: a store that cannot be reached loses it, and only your server can guarantee that a submission is processed once.

### `"manual"`

```typescript
persistence({ store, key: "user:123:onboarding", strategy: "manual" })

// Later, when the user clicks "Save draft":
await store.save(key, engine.exportState()!);
```

Never auto-saves. You call `store.save()` yourself at exactly the points you choose. Use this for explicit "Save draft" buttons, where auto-saving would be surprising or where the user needs to opt in.

---

## The PathStore interface

Any persistence backend implements three methods. The interface lives in `@daltonr/pathwrite-core` and is re-exported from `@daltonr/pathwrite-store`:

```typescript
interface PathStore {
  save(key: string, state: SerializedPathState): Promise<void>;
  load(key: string): Promise<SerializedPathState | null>;
  delete(key: string): Promise<void>;
}
```

`save` receives the full serialised engine state as a plain JSON object. `load` returns the saved state or `null` when nothing is stored under that key. `delete` is called automatically when a path completes, so that a returning user starts fresh rather than restoring a finished path.

The `SerializedPathState` that flows through these methods looks like this:

```typescript
interface SerializedPathState {
  version: 2;
  pathId: string;
  currentStepId: string;
  earlierStepIds: string[];     // visited steps before it — where to go if it is removed
  data: PathData;               // all accumulated field values
  visitedStepIds: string[];
  attemptedStepIds?: string[];  // steps where Next was pressed — restores hasAttemptedNext
  skippedStepIds?: string[];    // steps shouldSkip resolved true — restores stepCount / progress
  stepEntryData?: PathData;     // data as it was on entering the current step — restores resetStep()
  stepEnteredAt?: number;
  pathStack: Array<{            // sub-path stack, populated when sub-paths are in use
    pathId: string;
    currentStepId: string;
    earlierStepIds: string[];
    data: PathData;
    visitedStepIds: string[];
    attemptedStepIds?: string[];
    skippedStepIds?: string[];
    subPathMeta?: Record<string, unknown>;
    stepEntryData?: PathData;
    stepEnteredAt?: number;
  }>;
  _status: PathStatus;
  initialData?: PathData;       // what the root path was started with — restores restart()
  hasValidated?: boolean;
  blockingError?: string | null;
}
```

A field marked `?` may be missing on load; the engine falls back to a sensible default for it.

It is plain JSON with no functions, no class instances, and no Pathwrite-specific encoding. A backend that stores and returns this object verbatim requires no Pathwrite knowledge at all.

---

## Built-in stores

### HttpStore

`HttpStore` persists state to a REST API. Configure it with a base URL and optional auth headers, then implement three endpoints on the server side. It also accepts `credentials` (e.g. `"include"` for cross-origin cookies), an `AbortSignal` (`signal`) that cancels every request when aborted, and `timeoutMs`, which aborts any single request that runs longer than that; an aborted or timed-out request is reported through `onError` like any other failure.

```typescript
import { HttpStore } from "@daltonr/pathwrite-store";

const store = new HttpStore({
  baseUrl: "/api/paths",
  headers: { Authorization: `Bearer ${token}` },
});
```

By default the store derives URLs from `baseUrl`:

```
PUT    {baseUrl}/state/{key}   — save
GET    {baseUrl}/state/{key}   — load  (return 404 when not found)
DELETE {baseUrl}/state/{key}   — delete
```

The server does not need any Pathwrite-specific logic. Any backend that stores a JSON document and returns it on request is sufficient. A minimal Express handler:

```typescript
import express, { type Request, type Response } from "express";

const app = express();
app.use(express.json());

app.put("/api/paths/state/:key",    (req: Request, res: Response) => { db.save(req.params.key, req.body); res.json({ ok: true }); });
app.get("/api/paths/state/:key",    (req: Request, res: Response) => { const s = db.load(req.params.key); s ? res.json(s) : res.status(404).end(); });
app.delete("/api/paths/state/:key", (req: Request, res: Response) => { db.delete(req.params.key); res.json({ ok: true }); });
```

When your API uses a different URL shape, pass custom builder functions:

```typescript
new HttpStore({
  baseUrl: "/v2",
  saveUrl:   (key) => `/v2/sessions/${userId}/paths/${encodeURIComponent(key)}`,
  loadUrl:   (key) => `/v2/sessions/${userId}/paths/${encodeURIComponent(key)}`,
  deleteUrl: (key) => `/v2/sessions/${userId}/paths/${encodeURIComponent(key)}`,
});
```

When your access tokens rotate during a long session, pass a function for `headers` instead of a static object. It is called on every request:

```typescript
new HttpStore({
  baseUrl: "/api/paths",
  headers: async () => ({
    Authorization: `Bearer ${await getAccessToken()}`,
  }),
});
```

Use `onError` to capture failures without letting them surface as unhandled rejections:

```typescript
new HttpStore({
  baseUrl: "/api/paths",
  onError: (error, operation, key) => {
    Sentry.captureException(error, { extra: { operation, key } });
  },
});
```

### LocalStorageStore

`LocalStorageStore` persists to browser `localStorage`. It requires no server and works for anonymous sessions, draft state, and any scenario where server-side persistence is not needed.

```typescript
import { LocalStorageStore } from "@daltonr/pathwrite-store";

const store = new LocalStorageStore();                          // default localStorage
const store = new LocalStorageStore({ storage: sessionStorage }); // sessionStorage
const store = new LocalStorageStore({ prefix: "myapp:paths:" }); // custom key prefix
const store = new LocalStorageStore({ storage: null });          // in-memory (tests)
```

In Node and test environments, `LocalStorageStore` falls back to an in-memory store automatically — you do not need to guard the import.

### AsyncStorageStore

`AsyncStorageStore` persists to any async key-value store. On React Native the standard choice is `@react-native-async-storage/async-storage`, but any object satisfying the `AsyncStorageAdapter` interface works.

```typescript
import { AsyncStorageStore } from "@daltonr/pathwrite-store";
import AsyncStorage from "@react-native-async-storage/async-storage";

const store = new AsyncStorageStore({
  storage: AsyncStorage,
  prefix: "myapp:paths:",
});
```

---

## restoreOrStart()

The most common persistence pattern is: attempt to load a saved session; if one exists, resume it; otherwise start fresh. `restoreOrStart()` handles this in a single call.

```typescript
import { AsyncStorageStore, persistence, restoreOrStart } from "@daltonr/pathwrite-store";
import { usePath } from "@daltonr/pathwrite-react";
import AsyncStorage from "@react-native-async-storage/async-storage";

const store = new AsyncStorageStore({ storage: AsyncStorage });
const key = `user:${userId}:onboarding`;

const { engine, restored } = await restoreOrStart({
  store,
  key,
  path: onboardingPath,
  initialData: { name: "", email: "", plan: "" },
  observers: [
    persistence({ store, key, strategy: "onNext" }),
  ],
});

// engine is a plain PathEngine — pass it to any adapter
const { snapshot, next } = usePath({ engine });

if (restored) {
  // Optionally surface a "Resuming your progress from step X" banner
}
```

Internally, `restoreOrStart` calls `store.load(key)`. When a saved state is found, it calls `PathEngine.fromState(saved, pathDefinitions, { observers })` to reconstruct the engine at the saved step with the saved data. When nothing is found, it creates a fresh `PathEngine` and calls `engine.start(path, initialData)`. Observers are wired before the first event fires in both cases, so no event is missed regardless of which path is taken.

If the path uses sub-paths, list them in its [`subPaths`](06-sub-paths.md#listing-a-paths-sub-paths), so that a draft saved with one open can be restored. A sub-path that is not listed can be passed in the `pathDefinitions` option instead, as `{ [subPath.id]: subPath }`.

If an open sub-path cannot be found, because it was never listed or a later release renamed or removed it, the user goes back to the step that opened it. They lose what they had entered in the sub-path, and nothing else. `restored` is still `true`, `onRestoreError` is not called, and a console warning names the sub-path.

### When the workflow has changed

A draft can stay open for months, and the workflow may change in the meantime. The draft remembers its step by `id`, so the user returns to the step they were on, wherever it is now:

| What changed | Where the draft opens |
|---|---|
| Steps were added, removed or moved | The step the user was on |
| The step they were on was removed | The nearest step before it that they had visited |
| None of those is left either | The first step that was not skipped for them |

All their answers are kept, including those from a removed step. If the removed step had a sub-path open, the sub-path is closed and what was entered in it is lost, with a warning in the console. A step with a new `id` is a new step, so renaming one counts as removing it.

**A step added before the user's place is not shown to them.** Pathwrite cannot tell whether it matters, so if it does, choose one of these:

- **Ask for it at the end.** Give the last step a `canMoveNext` that checks for the new answer, with a `reason` that says which step to go back to.
- **Let open drafts finish on the old workflow.** Give the changed path a new `id`, and pass the old one in `pathDefinitions` for as long as drafts of it are open:

```typescript
const { engine } = await restoreOrStart({
  store,
  key,
  path: onboardingPathV2, // new drafts
  pathDefinitions: { [onboardingPath.id]: onboardingPath }, // drafts already open
  observers: [persistence({ store, key })],
});
```

Do not change the `id` without passing the old definition: a draft whose path cannot be found is deleted, as the next section explains.

### When the saved state cannot be loaded

There are two different problems, and they are handled differently.

**The record was read, but is no use.** It is corrupt, or the path itself has been renamed. Nothing will ever make it loadable, so `restoreOrStart` reports the error through the optional `onRestoreError` callback (or `console.warn` when none is given), deletes the record on a best-effort basis, and starts fresh with `restored: false`.

**The store could not be read.** The network is down, the server answered 503, or a token expired. The user may or may not have saved progress, and a path started now would save over it. So nothing starts until your app decides, through `onLoadFailed`:

```typescript
const { engine } = await restoreOrStart({
  store,
  key,
  path: onboardingPath,
  observers: [persistence({ store, key })],
  onLoadFailed: async (error) => {
    // Your own dialog: "We're having a problem connecting to storage.
    // If you continue, any previously saved form will be lost."
    const goOn = await askWhetherToContinue(error);
    return goOn ? "startFresh" : "retry";
  },
});
```

- `"retry"` loads again, and calls `onLoadFailed` again if that fails too. If you answer without asking anyone, wait a moment first.
- `"startFresh"` starts a new path and saves as usual, replacing whatever was stored under the key.

Without `onLoadFailed`, `restoreOrStart` rejects with the error and leaves the store alone, so catch it and show a message.

A record saved by a **newer version of Pathwrite** is handled the same way, for example after you roll back a release. It is good, but this version cannot read it. The error is a `NewerStateError`, so you can tell it apart: trying again will not help until the app is updated.

### Choosing a key

You choose the key, and with it how many drafts a user can have:

- **One fixed key per user**, such as `user:123:onboarding`, suits a short form that is done once. There is one draft, and starting again replaces it.
- **A key per draft**, such as `claim:8f3a`, suits anything long, or anything a user may have several of. New work never replaces an older draft. Your app keeps the list of drafts and opens one by its key. If a draft that you know exists cannot be loaded, offer only to try again: leave `onLoadFailed` out and catch the error.

Pass the same key and store to `restoreOrStart` and `persistence`.

### Completion cleanup

When a path completes, the `persistence` observer automatically calls `store.delete(key)`. A user who returns after finishing the path starts fresh. If the delete fails, the observer writes a record marked `completed` in its place, so `restoreOrStart` still starts fresh; that record holds none of the user's data. The sole exception is the `"onComplete"` strategy, which saves a final record and deliberately leaves it in place — `restoreOrStart` treats any record with `_status: "completed"` as finished and starts fresh, so a leftover completed record never resumes.

### Cancelling

When the user cancels the whole path, the observer deletes the saved record by default, so a user who returns starts fresh rather than finding the form they abandoned already filled in. The delete goes through the same queue as every save, so a save still on its way lands first and the delete removes it, and a new path started straight away ("Start over") is saved behind the delete rather than wiped by it.

Because a cancel deletes the draft, one stray press can lose a long form. Give the path a `confirmCancel` question so that the shell's Cancel button asks first:

```typescript
const onboardingPath: PathDefinition = {
  id: "onboarding",
  confirmCancel: "Discard your answers? Your saved draft will be deleted.",
  steps: [ /* ... */ ],
};
```

If the user chooses Keep, nothing is cancelled and the record stays. A `cancel()` you call yourself does not ask; see [Confirming a cancel](02-adapters.md#confirming-a-cancel).

If your Cancel means "close for now", keep the record so the next session resumes it:

```typescript
persistence({ store, key: "user:123:onboarding", strategy: "onNext", cancelBehaviour: "keep" })
```

Cancelling a sub-path returns to its parent and never deletes anything. Under `"onComplete"` there is no resumable record, so a cancel leaves an earlier audit record in place. If the delete fails, the record stays and the next session resumes the cancelled path; nothing is submitted by resuming it.

### Flushing and disposing

`persistence()` returns the observer with two extra methods. `flush()` saves right now — cancelling any pending debounce window — and resolves once every queued store operation has landed; call it when the page is hidden, or before the host component unmounts, so a debounced save is never lost. A save that failed is not counted as saved, so the next `flush()` writes that state again; and once the path has completed, `flush()` writes nothing, so it never brings back the record of a finished path. Under `"onComplete"`, `flush()` writes nothing mid-path; it only waits for the audit record to land. `dispose()` cancels a pending debounce window and makes the observer ignore every later event, so a timer never outlives the component that created it.

```typescript
const saver = persistence({ store, key, strategy: "onEveryChange", debounceMs: 500 });
const engine = new PathEngine({ observers: [saver] });

document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "hidden") void saver.flush();
});
// on unmount:
await saver.flush();
saver.dispose();
```

`visibilitychange` covers closing the tab, moving to another page, and switching apps on a phone, where `beforeunload` often never fires. `HttpStore` sends its writes with `keepalive`, so the browser finishes them after the page has gone. Browsers allow that for up to 64 KB at a time. A larger state is sent as an ordinary request, which may be lost if the user leaves before it is on its way.

`HttpStore.load()` treats a `204 No Content` or an empty body as "no saved state" and returns `null`; a body that is not JSON, or JSON that is not a `SerializedPathState`, is reported through `onError` and rejected — `restoreOrStart` then starts fresh. Any other failure is rejected too, and `restoreOrStart` asks `onLoadFailed` ([see above](#when-the-saved-state-cannot-be-loaded)).

---

**A page can open while the last one is still saving.** React, for one, runs one page's cleanup and the next page's effect in the same turn, so `await saver.flush()` cannot hold the next page back. `restoreOrStart()` does: it waits for every save to the same store object and key that has not landed yet. Create the store once and share it, so that both pages use the same one.

---

## One workflow, several people

`persistence()` is for a workflow that **one person at a time** works on. It saves the whole draft, so if two people have the same draft open, the last save wins and the other person's work is gone.

There are two ways to involve more people.

**In turn.** Pass the draft on: the next person loads it with `restoreOrStart()` and continues on the same step. Your app records who has it, and lets only that person open it.

**At the same time.** For approvals that may arrive in any order, don't let anyone's page save the workflow. Each person sends only their own decision, and the code that receives it, usually on your server, moves the workflow along. The rules stay in the definition:

```typescript
import type { PathDefinition } from "@daltonr/pathwrite-core";

type Decision = "approve" | "return";
type ApprovalData = { reviewers: string[]; decisions: Record<string, Decision> };

const returned = (data: ApprovalData) => Object.values(data.decisions).includes("return");

export const approvalPath: PathDefinition<ApprovalData> = {
  id: "approval",
  steps: [
    {
      id: "reviews", // everyone in `reviewers`, in any order
      canMoveNext: ({ data }) =>
        returned(data) || data.reviewers.every((who) => data.decisions[who] === "approve"),
    },
    {
      id: "final",
      shouldSkip: ({ data }) => returned(data),
      canMoveNext: ({ data }) => "manager" in data.decisions,
    },
  ],
};
```

Start it once, when the approval is asked for, and save `engine.exportState()`. Then, for each decision:

```typescript
async function decide(key: string, who: string, decision: Decision) {
  const saved = await store.load(key); // the latest version, not the one the page was showing
  if (!saved) throw new Error("There is no such approval.");
  const engine = PathEngine.fromState<ApprovalData>(saved, { approval: approvalPath as PathDefinition });

  const { data } = engine.snapshot()!;
  await engine.setData("decisions", { ...data.decisions, [who]: decision });
  await engine.next(); // stays on the step until every approval is in

  await store.save(key, engine.exportState()!);
}
```

Two things are yours to do, because they depend on your login and your database:

- **Check who is asking.** Take `who` from the session, not from the request, and make sure that the current step is waiting for them.
- **Handle one decision at a time.** Two calls that load the same version would each save without the other's decision. Put the load and the save in one transaction that locks the record, or have the save fail if the record has changed since the load, and try again.

---

## Offline patterns

Two separate offline concerns often get conflated, and conflating them leads to the wrong solution for each. They are handled by different parts of the architecture.

### Reference data — service layer caching (Chapter 8)

Reference data is information the workflow needs to display its UI: role lists, country selectors, product catalogues. This data is not entered by the user — it comes from the server. The offline strategy for reference data is to pre-fetch it while the device is online and serve from cache when it is not. Because this is handled entirely within the service interface (via `defineServices` with `cache: "auto"` and an explicit `prefetch()` call), the path definition and the step components never observe the difference between a live API call and a cache read.

### Captured data — local write, sync on reconnect

Captured data is what the user enters as they progress through the path. The engine collects it; persistence saves it. Offline captured data requires writing locally without a network and syncing to the backend when connectivity returns.

Wire `LocalStorageStore` as the primary store and use `HttpStore` as a secondary sync target. The local store never requires connectivity; the HTTP store gets a chance to save whenever the network is available:

```typescript
import { PathEngine } from "@daltonr/pathwrite-core";
import { LocalStorageStore, HttpStore, persistence } from "@daltonr/pathwrite-store";

const localStore  = new LocalStorageStore({ prefix: "myapp:" });
const remoteStore = new HttpStore({
  baseUrl: "/api/paths",
  onError: (err, operation, key) => {
    if (operation === "save") queueForSync(key, engine.exportState()!);
  },
});

const engine = new PathEngine({
  observers: [
    // Write locally on every change — never requires network
    persistence({ store: localStore, key, strategy: "onEveryChange", debounceMs: 200 }),
    // Attempt to write remotely on step advance — queue on failure
    persistence({ store: remoteStore, key, strategy: "onNext" }),
  ],
});
```

When the device comes back online, drain the sync queue:

```typescript
window.addEventListener("online", async () => {
  for (const { key, state } of await syncQueue.drain()) {
    await remoteStore.save(key, state);
  }
});
```

The path definition sees none of this. It calls `next()` and `setData()` exactly as normal. Whether writes land in `localStorage` or on a server, whether reference data comes from the network or from cache, is invisible to the workflow itself. That separation is intentional — it is what makes the same path definition usable across environments that have fundamentally different connectivity characteristics.

---

## Writing a custom store

Any object implementing the three-method `PathStore` interface is a valid store. You might write a custom store to target MongoDB, SQLite, MMKV for React Native, or IndexedDB for large browser-side payloads. Here is a complete IndexedDB implementation:

```typescript
import type { PathStore, SerializedPathState } from "@daltonr/pathwrite-core";

class IndexedDbStore implements PathStore {
  private db: IDBDatabase | null = null;

  private async open(): Promise<IDBDatabase> {
    if (this.db) return this.db;
    return new Promise((resolve, reject) => {
      const req = indexedDB.open("pathwrite", 1);
      req.onupgradeneeded = () => req.result.createObjectStore("states");
      req.onsuccess = () => { this.db = req.result; resolve(req.result); };
      req.onerror = () => reject(req.error);
    });
  }

  async save(key: string, state: SerializedPathState): Promise<void> {
    const db = await this.open();
    return new Promise((resolve, reject) => {
      const tx = db.transaction("states", "readwrite");
      tx.objectStore("states").put(state, key);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  }

  async load(key: string): Promise<SerializedPathState | null> {
    const db = await this.open();
    return new Promise((resolve, reject) => {
      const tx = db.transaction("states", "readonly");
      const req = tx.objectStore("states").get(key);
      req.onsuccess = () => resolve(req.result ?? null);
      req.onerror = () => reject(req.error);
    });
  }

  async delete(key: string): Promise<void> {
    const db = await this.open();
    return new Promise((resolve, reject) => {
      const tx = db.transaction("states", "readwrite");
      tx.objectStore("states").delete(key);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  }
}
```

Pass it to `persistence()` exactly as you would a built-in store:

```typescript
const engine = new PathEngine({
  observers: [
    persistence({ store: new IndexedDbStore(), key: "user:123:onboarding" }),
  ],
});
```

`HttpStore` in `@daltonr/pathwrite-store` is itself a consumer of this same interface — no special treatment, no private APIs. If you need to share the "when do I fire?" logic with other observers (logging, analytics, a MongoDB Atlas SDK), you can use `matchesStrategy` from `@daltonr/pathwrite-core` to build observers that respond to the same event conditions as the built-in persistence observer.

---

Persistence is the last piece of the single-app story. Chapter 10 takes the next step: treating the workflow itself as a publishable, versioned package that multiple apps and frameworks can share.

© 2026 Devjoy Ltd. MIT License.
