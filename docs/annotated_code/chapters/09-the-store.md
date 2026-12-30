# 9. The store, and services

The engine can describe itself and be rebuilt from the description. The store package decides **when** to save, **where** to put it, and what to do when either goes wrong. It's a separate package because plenty of apps don't need it, and the engine doesn't know it exists.

## Three methods

A store is anything with these:

```source packages/core/src/index.ts PathStore
```

Three are supplied. `LocalStorageStore` uses the browser, `AsyncStorageStore` uses the same kind of storage on a phone, and `HttpStore` talks to a server. The first two differ only in where the storage comes from, so they share one short class:

```source packages/store/src/key-value-store.ts KeyValueStore.load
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

Each operation starts when the one before has ended, whether it worked or not. With `atOnce`, which only `flush()` uses, an operation that has nothing to wait for starts immediately, so `localStorage` is up to date before `flush()` has even returned. `trackWrite` notes that a write is under way, for the next page to see. The others are handled where a save is requested:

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
to: if (answer !== "retry") throw err;
```

Just before this, the function waits for any write to the same record that `trackWrite` knows of. A page often opens in the same moment as another one closes, and without that wait it would load the record from before the last save, and then save over it.

This is where the two kinds of failure are separated. An unusable record is reported and deleted, and the path starts afresh. If the store couldn't be read, there may be a good record in it, and a path started now would save over it. So the function doesn't decide. It asks the app, which can ask the user, and nothing starts until there's an answer. A record saved by a newer version of Pathwrite is treated the same way: this version can't read it, but a later one can.

An app that doesn't supply `onLoadFailed` gets the error. That's a deliberate choice of the lesser evil: an error can be seen and tried again, and lost work can't be brought back.

```source packages/store/src/index.ts restoreOrStart
from: if (saved !== null)
to: return { engine, restored: false };
```

`closeUnlistedSubPaths` is for a draft with a sub-path open that can't be found any more, perhaps because a release renamed it. The user goes back to the step that opened it, instead of losing the whole draft. Chapter 10 shows how.

So a bad record never locks a user out, and an outage never costs them their work without their say.

## Over HTTP

`HttpStore` is mostly careful plumbing. Each operation has the same shape:

```source packages/store/src/index.ts HttpStore.save
```

The interesting part is `request`, which joins two reasons for giving up, the app's own signal and a time limit, into the single signal that `fetch` accepts:

```source packages/store/src/index.ts HttpStore.request
```

A save is often made just as the user leaves, and a browser drops the requests of a page that's gone. `keepalive` asks it to finish them. Browsers refuse that for more than 64 KB at once, so the store counts what's open, and sends anything over the limit in the ordinary way.

The `finally` matters. Without it, a finished request would leave behind a timer and a listener on the app's signal, one for every save, and would still be counted as open.

`fetch` resolves as soon as the headers arrive, before the body has. So the response is read *inside* `request`, by the `handle` function it's given. Read afterwards, it would have no time limit, and a server that stalled half-way through would leave the app waiting for ever.

## Services

The core package holds one more helper, `defineServices`, in a file of its own. It has nothing to do with paths. Steps often load the same reference data, such as a list of roles or countries, and this wraps those functions with a cache and retries:

```example services
```

Two calls at once made one request between them, which failed and was tried again. The later call made none.

```source packages/core/src/services.ts defineServices
from: async function callMethod(
to: inFlight.set(key, promise);
```

It looks in memory, then for a call that's already on its way, then in storage, and only then calls the function. The key is the method's name and its arguments as JSON, so arguments should be plain values.

An answer lasts for `maxAgeMs`, counted from when it was given, so one read from storage isn't treated as new. Without that option it's kept until the app calls `clear()`. If `clear()` comes while a call is under way, `isWanted` stops its answer from being kept.

## What you can rely on

- Store operations for one observer never overlap or change order.
- A finished or discarded path isn't written back.
- A record that can't be *parsed* is deleted. If the store can't be *reached*, nothing is saved or deleted unless the app chooses to start afresh.
