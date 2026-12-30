# 1. What the engine remembers

The whole engine is one file with no dependencies, and most of that file is one class, `PathEngine`. Before looking at what it does, look at what it keeps.

## A path in progress

You write a `PathDefinition` once, and it never changes. Everything that *does* change while someone works through it is held in an `ActivePath`:

```source packages/core/src/index.ts ActivePath
```

It's a plain object with a position (`currentStepIndex`), the answers so far (`data`), and some notes the engine makes along the way. Three of those notes are worth remembering:

- **`stepEntryData`** is a copy of the data from the moment the current step was entered. It makes "reset this step" possible, and tells the engine whether anything has been edited.
- **`resolvedSkips`** holds the steps that were actually found to be skipped. `shouldSkip` can be asynchronous, so a snapshot can't work it out for itself; it can only report what the last navigation discovered.
- **`attemptedNextSteps`** holds the steps the user has tried to leave. A shell uses it to hold back error messages until someone has pressed Next, so an untouched form isn't covered in red.

## One path on top of another

A step can open a **sub-path**: a smaller flow that returns to that step when it ends. The engine handles this with two fields.

```source packages/core/src/index.ts PathEngine.activePath
```

```source packages/core/src/index.ts PathEngine.pathStack
```

`activePath` is the one the user is in. `pathStack` holds the ones waiting underneath, with the outermost first. Opening a sub-path pushes the current path onto the stack, and finishing it pops the path back off. Because each level is a complete `ActivePath`, a parent and a sub-path can use the same step ids without getting in each other's way.

Notice that `pathStack` is `readonly`. The array is never replaced, only its contents are.

## Is it busy?

The rest of the engine's fields describe what is happening now. Two of them look alike, and the difference matters.

```source packages/core/src/index.ts PathEngine._busy
```

```source packages/core/src/index.ts PathEngine._pending
```

- **`_busy`** is for the engine itself. While it's true, a second navigation is ignored. This is what makes a double-click on Next harmless.
- **`_pending`** is for everyone else. It says which action is running and which phase it has reached, so a shell can show "Checking…" or "Saving…".

They're separate because they change at slightly different times. `_busy` is set before anything is announced, so that even a subscriber reacting to the very first event can't start a competing navigation.

## What everyone else sees

Nobody outside the engine touches an `ActivePath`. They get a **snapshot**: a new, plain object built each time it's asked for. This is how it starts:

```source packages/core/src/index.ts PathEngine.snapshot
from: public snapshot()
to: }));
```

`progress` holds the step numbers, and a small helper works them out:

```source packages/core/src/index.ts PathEngine.progressOf
```

The step numbers a user sees aren't the engine's own. The engine counts every step in the definition. The helper removes the ones known to be skipped and counts what's left, so "step 2 of 3" is true from the user's side. At first, nothing has been skipped yet, so a step that will turn out to be skipped is still counted.

If a sub-path is open, the paths waiting for it are on the stack. The snapshot calls the same helper for each of them, and the result is `parents`, from the outermost inwards. The first one is also given as `rootProgress`, which the shells use to keep the outer progress bar on screen.

The end of the function builds the answer:

```source packages/core/src/index.ts PathEngine.snapshot
from: status: this._status,
to: data: { ...active.data } as TData,
```

Two things happen on every snapshot that you might not expect. `fieldErrors`, `fieldWarnings` and `canMovePrevious` are *called* here, so they run after every keystroke and should be quick. And `data` is copied, so changing a snapshot's `data.name` does nothing to the engine. The copy is only one level deep, though: an object *inside* the data is still shared.

There's a `canMovePrevious` here but no `canMoveNext`, and that's deliberate. A step can still have a `canMoveNext` guard, but it runs only when someone tries to move on. A snapshot used to report its answer too, which meant running it after every keystroke, and it tempted people to disable the Next button. A disabled button can't tell you what's wrong. Pressing Next can.

This program shows both ideas, the skipped step and the stack:

```example two-views
```

The first line says "1 of 4" because the engine hasn't reached the `company` step to ask about it. After one Next it knows, and the total drops to 3. The last line shows a sub-path in charge, one level down, with `signup` waiting on the stack.

## The rule behind the rest

An `ActivePath` that is stored in `activePath` or `pathStack` is called **committed**. The engine's most important rule is about committed state:

> A navigation never changes the committed position, or the committed data, until it has succeeded.

Starting a path is the one special case. There's no earlier position to keep, so the first step is shown while its `onEnter` is still running.

The next chapter shows how the rule is kept.
