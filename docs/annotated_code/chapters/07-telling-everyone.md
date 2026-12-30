# 7. Telling everyone

The engine has no idea what's listening. It could be a React component, a logger, a store or nothing at all. All of them get the same thing: an event, usually with a snapshot in it.

## Events

```source packages/core/src/index.ts PathEvent
```

Nearly everything is a `stateChanged`, with a `cause` saying which method was behind it. The others mark the moments an app usually cares about.

While there is a path, every change to it arrives as a `stateChanged`. So a listener that only wants to stay up to date needs no other event until the path is gone. When a sub-path finishes, for example, a `stateChanged` shows the parent again, and `resumed` follows to say what finished.

## Delivering them

```source packages/core/src/index.ts PathEngine.emit
```

```source packages/core/src/index.ts PathEngine.deliver
```

A subscriber is the app's code, so two things have to be planned for.

**It may throw.** One broken logger mustn't stop the others from hearing, and mustn't look like a failed navigation. So every call is caught and reported on the console.

**It may call the engine.** Suppose the first of two subscribers reacts to an event by changing the data. If that new event went out immediately, the second subscriber would hear the *new* event first and the old one after it, and would be left holding old news. So new events wait in a queue until everyone has heard the current one:

```example event-order
```

Both subscribers see 2 and then 3. The price is visible too: "first subscriber carries on" is printed before anyone sees 3. An event you cause from inside a subscriber arrives after your call returns, not during it.

When two events belong together, such as the final `stateChanged` and `completed`, or the one that brings a parent back and its `resumed`, they're queued in one call, so nothing can come between them.

## Working out a snapshot

Chapter 1 showed that a snapshot calls some of the app's functions: `fieldErrors`, `fieldWarnings` and `canMovePrevious`. That needs care. A snapshot is taken on every keystroke and can't wait for a promise, and it must never fail.

All three go through one method. `fallback` is what the snapshot says when there's no answer: `true` for `canMovePrevious`, and no messages for the other two.

```source packages/core/src/index.ts PathEngine.evaluateSync
```

Read it as a list of things that can go wrong:

- **The function is asynchronous.** The only way to find out is to call it once. After that it's remembered in `_knownAsyncFns` and not called again, because a function that asks a server mustn't do so on every keystroke. For `canMovePrevious`, the snapshot says "yes, you can go back", and the real answer comes when the user tries.
- **The function reads the snapshot itself.** That would call the function again, and so on for ever. `_evaluating` notices and breaks the circle.
- **The function throws.** Often it's because some data hasn't loaded yet. The snapshot reports a warning and carries on.

In each case the snapshot is optimistic. That's right for drawing a screen, since a Back button that's wrongly enabled is still checked when it's pressed.

**Next isn't so forgiving.** When a step has no `canMoveNext`, pressing Next calls `fieldErrors` to decide (chapter 2 has the code). There, "no errors" would let the user past a step that nobody has checked. So a `fieldErrors` that throws, or returns a promise, makes Next fail, and the user stays where they are.

## Two ways to listen

`subscribe()` adds a listener at any time, and returns a function that removes it. Observers are given to the constructor:

```source packages/core/src/index.ts PathEngine.constructor
```

The differences are small but useful. An observer is there before the first event, stays for the engine's lifetime, and receives the engine as well as the event. That makes it a natural fit for saving, which is the main use for it.

Such code usually doesn't want every event, so the common answers to "when?" have names:

```source packages/core/src/index.ts matchesStrategy
```

The first two wait for `pending` to be empty. A navigation announces every phase, and saving four times for each press of Next would be wasteful.

`onNext` isn't quite what its name says. It also fires when a sub-path is cancelled. Otherwise the last save would be from *inside* the sub-path, and restoring it would put the user back in something they'd left.

## Waiting for quiet

```source packages/core/src/index.ts PathEngine.settled
```

Tests, servers and scripts often need to know when the engine has finished whatever it's doing. `settled()` waits for that. It reports the state, not success: a navigation that failed has settled too, so look at the snapshot it gives you.

## What you can rely on

- Every subscriber hears every event, in the order things happened.
- A subscriber that throws harms nobody else.
- `snapshot()` never throws because of a step's functions, and never waits.
