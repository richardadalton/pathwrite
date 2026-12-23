# 9. The store, and services

The engine can describe itself and be rebuilt from the description. The store package decides **when** to save, **where** to put it, and what to do when either goes wrong. It's a separate package because plenty of apps don't need it, and the engine doesn't know it exists.

## Three methods

A store is anything with these:

```source packages/core/src/index.ts PathStore
```

Three are supplied. `LocalStorageStore` uses the browser, `AsyncStorageStore` uses the same kind of storage on a phone, and `HttpStore` talks to a server. The first two are almost the same class, and short:

```source packages/store/src/local-store.ts LocalStorageStore.load
```

The important part is the error it throws.

```source packages/store/src/errors.ts UnusableStateError
```

"The saved text is garbage" and "the server is down" both arrive as an exception from `load`. They need opposite treatment: garbage will never get better and should be thrown away, but a server that's down tells you nothing about what it's holding. If you write a store of your own, make the same distinction.

## Two functions to connect it

```example attach-a-store
```

`persistence()` makes an observer that saves. `restoreOrStart()` loads, and gives you an engine either way. Finishing the path deleted the record, so the third visit started afresh. That's the whole idea, and in a perfect world it would be thirty lines of code. The rest exists because stores are slow and sometimes fail.

## Saving

Three things can go wrong with the obvious version, which would call `store.save()` whenever something changes.

1. **Saves can overtake each other.** Two requests are sent, the second arrives first, and the older one overwrites it.
2. **Saves pile up.** If a save takes a second and the user presses Next three times, two of the saves are pointless.
3. **A save can come back from the dead.** The path finishes and its record is deleted. Then a save that was still waiting writes it again, and next week the user is offered a form they've already submitted.

A queue deals with the first:

```source packages/store/src/index.ts persistence
from: const enqueue = 
to: };
```

Each operation starts when the one before has ended, whether it worked or not. The others are handled where a save is requested:

```source packages/store/src/index.ts persistence
from: const performSave = 
to: options.onSaveError?.(err);
```

- `saveQueued` deals with piling up. The state is exported when the save *starts*, not when it's asked for, so one waiting save covers every change made before its turn comes.
- `finished` and `session` deal with coming back from the dead. Once a path has completed, nothing more is saved until a new one starts. And each save carries the number of the session that asked for it, so that one left over from before a completion or a cancel does nothing when its turn comes.
- `changedSinceSave` goes back to true if the save fails, so the next attempt knows there's still something to write.

It's hard to hold all of these flags in your head at once. This is the most difficult code in the packages, and a good candidate for a redesign.

The end of a path has its own twist:

```source packages/store/src/index.ts persistence
from: const performDelete = 
to: await options.store.save(options.key, tombstone);
```

If the delete fails, the last saved record is still there, and it says "on the final step, ready to submit". Restoring it would invite the user to submit twice. So the engine writes over it with a *tombstone*, a record with no data in it that's marked as completed. `restoreOrStart()` won't resume one of those.

## Restoring

```source packages/store/src/index.ts restoreOrStart
from: let saved: SerializedPathState
to: report(error, "Could not read saved state")
```

This is where the two kinds of failure are separated. An unusable record is reported and deleted. Anything else is reported, and the record is left alone.

```source packages/store/src/index.ts restoreOrStart
from: if (readOk && saved !== null)
to: return { engine, restored: false };
```

Whatever happens, the caller gets an engine that works. A user is never locked out by a bad record.

Two weaknesses in this function are worth knowing about, and both come from the last few lines:

> **After a failed load, the fresh path saves over the old one.** The record is left alone by `restoreOrStart()`, but the observer is attached to the new engine with the same key. With the default strategy, the first press of Next replaces whatever was stored. If losing progress would matter to your users, check that your store can be reached before calling `restoreOrStart()`.

> **Any error from `fromState` counts as "unusable".** That includes a `StepChoice` whose `select` throws, perhaps only because something it needs hasn't loaded yet. Keep `select` to simple decisions about the data.

## Over HTTP

`HttpStore` is mostly careful plumbing. Each operation has the same shape:

```source packages/store/src/index.ts HttpStore.save
```

The interesting part is `request`, which joins two reasons for giving up, the app's own signal and a time limit, into the single signal that `fetch` accepts:

```source packages/store/src/index.ts HttpStore.request
```

The `finally` matters. Without it, a finished request would leave behind a timer and a listener on the app's signal, one for every save.

The limit covers the wait for a reply to *begin*. Reading the body afterwards isn't covered.

## Services

The engine's file holds one more helper, `defineServices`, which has nothing to do with paths. Steps often load the same reference data, such as a list of roles or countries, and this wraps those functions with a cache and retries:

```example services
```

Two calls at once made one request between them, which failed and was tried again. The later call made none.

```source packages/core/src/index.ts defineServices
from: async function callMethod(
to: if (inFlight.has(key)) return inFlight.get(key);
```

It looks in memory, then in storage, then for a request that's already on its way, and only then calls the function. The key is the method's name and its arguments as JSON, so arguments should be plain values.

There's no expiry. With `storage`, an answer is kept until something else clears it, so don't use that for anything that changes.

## What you can rely on

- Store operations for one observer never overlap or change order.
- A finished or discarded path isn't written back. (There's one rare exception today: calling `flush()` while a finished path is restarting and waiting for its first `shouldSkip`.)
- A record that can't be *parsed* is deleted. A store that can't be *reached* isn't touched by the load itself, but see the first warning above.
