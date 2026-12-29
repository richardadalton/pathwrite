# 3. When it goes wrong

A server is down, so `onLeave` throws. Or the user presses "Start over" while a guard is still waiting. The first is a failure, the second is work that has been overtaken, and the engine treats them differently: a failure is shown to the user, and overtaken work disappears without a trace.

## A failure costs nothing

Look again at the end of `_navigate`:

```source packages/core/src/index.ts PathEngine._navigate
from: const retry = () =>
to: await this.commit(draft, outcome, cause);
```

If anything in the operation throws, control goes to `_fail` and `commit` is never reached. The draft is simply forgotten. There's no undo code, because there's nothing to undo.

```source packages/core/src/index.ts PathEngine._fail
```

What's left is a record of what happened: the message, the action, the phase it had reached, and how many times it's been retried. The `phase` is what lets a shell say something useful:

```source packages/core/src/shell-labels.ts errorPhaseMessage
```

These are defaults. Every text a shell writes itself, this one included, can be replaced through its `labels`, so an app can be in any language.

## Trying again

The last thing a failure keeps is `retry`, a function that starts the same navigation again. The public method just calls it:

```source packages/core/src/index.ts PathEngine.retry
```

It starts **from the beginning**, guard included. That follows from the design: the draft was dropped, so there's nothing to resume from. It has a consequence for anyone writing hooks:

> A hook can run more than once for a single move. If `onLeave` charges a card and then `onEnter` fails, a retry calls `onLeave` again.

This shows it. `onEnter` fails twice, then works:

```example fail-and-retry
```

`onLeave` ran three times. Its `reserved` field appears only at the end, because the first two drafts that contained it were thrown away. After each failure the user is still on `basket`, with exactly the data they had before.

The retry count is there so that a shell can change its advice. After the second failed retry, the shells say "Still having trouble" instead of "Something went wrong", unless their `labels` say otherwise. Only `retry()` keeps the count going. Any fresh action, such as pressing Next again, starts it from zero:

```source packages/core/src/index.ts PathEngine.clearFailure
```

## Overtaken

`start()` and `restart()` work even while the engine is busy. They have to: a "Start over" button that ignores you because something is slow would be infuriating. But the old navigation is still out there, waiting on a promise. JavaScript can't stop it. One day it will wake up and carry on.

The engine deals with this using a number.

```source packages/core/src/index.ts PathEngine._generation
```

Every `start()` or `restart()` adds one to it. Every navigation notes the number when it begins, and compares it whenever it wakes up. If they differ, the path it was working on is gone.

```source packages/core/src/index.ts PathEngine.isStale
```

```source packages/core/src/index.ts PathEngine.assertLive
```

`STALE` is a private marker. Throwing it is the quickest way out of whatever the operation was doing, and it lands in the `catch` block above, which checks `isStale` first and returns. No error is recorded, no event is sent, and the caller's promise resolves normally.

`assertLive` is called at the top of every function that is about to run a hook:

```source packages/core/src/index.ts PathEngine.leaveStep
```

It would seem enough to check after each `await`. It isn't quite: another call can slip in between one function finishing its check and its caller continuing. Checking right beside the hook closes that gap.

```example overtaken
```

"Start over" arrives while `onLeave` is waiting. When `onLeave` finally finishes, "entered second" is never printed, and the new run is untouched, with its original data.

What this can't do is take back work already under way. If that `onLeave` had sent a request, the request was still sent. The engine only promises that its result won't reach the new run.

## What you can rely on

Together, chapters 2 and 3 give the engine's basic promises:

- What you see is always a state the path was really in, never one halfway between two steps.
- A move that's refused or fails leaves the position and the data as they were.
- Typing during a move isn't lost, unless a hook set the same field, or the path was completing.
- A second press while the engine is busy does nothing.
- Starting again always works, and the old run can't interfere with the new one.
- A hook may run more than once, so make it safe to repeat.
