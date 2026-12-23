# 2. One press of Next

The user presses Next. Between that press and the next step appearing, a guard may ask a server a question, a hook may save, several steps may be skipped, and another hook may load something. Any of these can take seconds, and any can fail.

The engine treats all of it as one **transaction**. Like a database, it makes its changes on a private copy, and either keeps all of them or none.

<figure>
<svg viewBox="0 0 720 250" role="img" aria-label="A navigation clones the committed path into a draft, runs the guard and hooks on the draft, then either commits it, or drops it if it is blocked or fails.">
<g font-size="14" fill="#1d1d27" text-anchor="middle">
<rect x="10" y="20" width="160" height="60" rx="8" fill="#f1ecfc" stroke="#6d3fd9"/><text x="90" y="46" font-weight="600">Committed</text><text x="90" y="65" font-size="12" fill="#5d5d70">on step "email"</text>
<rect x="550" y="20" width="160" height="60" rx="8" fill="#f1ecfc" stroke="#6d3fd9"/><text x="630" y="46" font-weight="600">Committed</text><text x="630" y="65" font-size="12" fill="#5d5d70">on step "plan"</text>
<path d="M170 50H542" stroke="#6d3fd9" stroke-dasharray="4 5" fill="none"/><text x="356" y="40" font-size="12" fill="#5d5d70">what everyone sees: still "email", with a phase</text>
<rect x="150" y="135" width="420" height="50" rx="8" fill="#fff" stroke="#5d5d70" stroke-dasharray="5 4"/><text x="190" y="165" font-weight="600">Draft</text>
<text x="272" y="165">guard</text><text x="352" y="165">onLeave</text><text x="434" y="165">skips</text><text x="516" y="165">onEnter</text>
<g fill="none" stroke="#5d5d70"><path d="M298 160h20M386 160h24M458 160h24"/></g>
<g fill="none" stroke="#6d3fd9" stroke-width="2"><path d="M90 80C90 130 110 160 142 160"/><path d="M135 154l9 6-9 6"/><path d="M570 160C612 160 630 130 630 90"/><path d="M624 97l6-9 6 9"/></g>
<text x="84" y="160" font-size="12" text-anchor="end" fill="#6d3fd9">clone</text><text x="648" y="140" font-size="12" text-anchor="start" fill="#6d3fd9">commit</text>
<path d="M360 185v28" stroke="#b3261e" stroke-width="2" fill="none"/><path d="M354 207l6 9 6-9" stroke="#b3261e" stroke-width="2" fill="none"/><text x="360" y="236" font-size="12" fill="#b3261e">blocked or failed: the draft is dropped</text>
</g></svg>
</figure>

## The way in

`next()` itself is short:

```source packages/core/src/index.ts PathEngine.next
```

It ignores the press if the engine is busy or the path is finished. Then it records that the user *tried* to leave this step. That happens outside the transaction on purpose: even if the move is refused, the attempt was real, and it's the moment a shell should start showing errors.

Everything else is handed to `_navigate`, along with a function that does the work specific to Next. `previous()`, `goToStep()`, `startSubPath()` and cancelling a sub-path all go through the same method with a different function. So the hard parts, such as being busy, failing and retrying, are written once.

## Running the transaction

```source packages/core/src/index.ts PathEngine._navigate
```

From the top:

1. **Refuse** if there's nothing to do. Nothing has changed yet, so a refused call leaves no trace.
2. **Clear any earlier failure**, now that this navigation is certain to run.
3. **Become busy**, and note the current `_generation`. Chapter 3 explains that number.
4. **Open a draft.**
5. **Announce the first phase**, then run the operation on the draft.
6. **Commit** the result, or record the failure.

The `phase` function is how the operation reports progress. Each call updates `_pending` and tells every subscriber. Since the first call comes before the first `await`, a shell can show a spinner straight away.

## The draft

```source packages/core/src/index.ts PathEngine.openDraft
```

This copies the active path and every path on the stack. A sub-path that finishes changes its parent too, so the parent has to be part of the transaction.

It also keeps a record about each copy, for the commit to use later:

```source packages/core/src/index.ts CloneRecord
```

These are needed because the user can carry on typing while all this is running. By the end, the original may hold newer keystrokes, and the copy may hold fields that hooks set. "Making it real", below, shows how the two are combined.

## What Next does

With the machinery out of the way, the logic of Next is easy to read:

```source packages/core/src/index.ts PathEngine.nextOp
```

It asks the guard, leaves the step, moves the index, skips what should be skipped, and enters whatever it lands on. If it runs off the end, the path is complete. It only touches `d`, the draft, and it doesn't commit anything. It returns an `Outcome` saying how things ended:

```source packages/core/src/index.ts Outcome
```

The guard comes first for a reason. A refused move must have no side effects, so `onLeave` must not have run.

```source packages/core/src/index.ts PathEngine.canMoveNext
```

If a step has a `canMoveNext`, that decides, **and `fieldErrors` isn't consulted**. If it has only `fieldErrors`, the step can be left when there are none. If it has neither, it can always be left. This surprises people: adding a `canMoveNext` to a step that relied on its `fieldErrors` stops those errors from blocking Next, unless the new guard checks them too.

Most of the `fieldErrors` branch is about functions that don't do their job. One that throws fails the navigation, as a guard that throws does, and so does one that returns a promise. Otherwise the user could leave a step that was never checked.

## Entering a step

```source packages/core/src/index.ts PathEngine.enterStep
```

The order here is deliberate. The copy for "reset this step" is taken *before* `onEnter` runs. The visit is recorded before `onEnter` too, with `isFirstEntry` worked out first and passed in.

`onEnter` doesn't change the data directly. It returns a **patch**, an object holding just the fields it wants to set, and the engine applies it to the draft and remembers which fields they were. `onLeave` works in the same way.

## Making it real

```source packages/core/src/index.ts PathEngine.commit
from: private async commit
to: this._blockingError = null;
```

A blocked navigation is simple: keep the reason, tell subscribers, and forget the draft.

The loop handles the user who kept typing. Those keystrokes went to the *committed* data, because `setData()` always does, while the draft was copied before they happened. Swapping the draft in as it stands would wipe them out. So the engine starts from the committed data as it is now, and lays only the patched fields over it:

- a field the user typed in is **kept**;
- a field that a hook set takes **the hook's value**, even if the user changed it meanwhile.

```example typing-meanwhile
```

The name typed during the save survives. The `status` typed during the save doesn't, because `onLeave` set that field.

A completed top-level path is the exception, and is skipped by the loop. Its `onComplete` has already been given the data, perhaps to submit it, so the final screen must show what was submitted and not something typed a moment later.

After the loop, two lines replace the active path and the stack. Nothing is awaited between them, so nobody can see a half-finished move.

## Watching it happen

This program has a slow guard, a slow `onLeave` that adds a field, and an `onEnter` that adds another. It prints what a subscriber sees at each event:

```example one-next
```

For the first three events the step is still `email` and the data hasn't changed, even though `onLeave` had already returned `emailChecked` by the third. Only the phase moves. Then, in a single event, the step changes and both new fields appear.

That's the transaction seen from outside, and it's why a shell can simply draw whatever the snapshot says.
