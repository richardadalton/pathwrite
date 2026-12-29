# 5. Back, jumps, skipped steps and choices

Next was the hard case. The other ways of moving use the same transaction, so each one is only a short operation on a draft. What's interesting is what each one checks, and what it doesn't.

## Back

```source packages/core/src/index.ts PathEngine.previous
```

```source packages/core/src/index.ts PathEngine.isTopLevelFirstStep
```

Back on the very first step does nothing at all. That includes leaving a failure alone: if "Try again" is on screen, pressing Back mustn't quietly remove what it would retry.

```source packages/core/src/index.ts PathEngine.previousOp
```

This mirrors `nextOp` with the direction reversed: guard, leave, move, skip, enter. Two things differ.

First, Back doesn't look at `fieldErrors`. A half-filled form shouldn't trap anyone. Only a `canMovePrevious` guard can refuse.

Second, running off the start isn't completion. In a sub-path, it means the user has backed out, so the sub-path is cancelled and its parent returns. In a top-level path it can only happen when every earlier step was skipped. There's nowhere to go, so the user stays where they are. The index is put back and the draft is committed anyway, because it holds the skips that were just found. They make this the first *visible* step, so the shells stop offering Back.

By then `onLeave` has run, although nobody left. It has to run first, because what it returns can change which steps are skipped.

## Skipping

```source packages/core/src/index.ts PathEngine.skipSteps
```

This walks in one direction until it finds a step that wants to be seen. A step with no `shouldSkip` always does. Each answer is recorded in `resolvedSkips`, and a step that is no longer skipped is taken out again.

So a skip isn't a permanent decision. The question is asked every time the user moves past, in either direction:

```example back-asks-again
```

The user began as a person, so `company` was skipped. They corrected that on the last step, and pressing Back went to `company`, which they'd never seen. The total grew from 2 to 3 at the same moment.

Between those two moves, the snapshot still said "2 of 2", although the data already said otherwise. The engine asks when someone moves, not on every keystroke, because the answer might take a trip to a server.

## Jumping

Tabs, "Edit" links on a review page and clickable progress bars all need to go straight to a step.

There are two methods for it, `goToStep()` and `goToStepChecked()`. Both are one line that calls `jump`:

```source packages/core/src/index.ts PathEngine.jump
```

A step id that doesn't exist is a mistake in the app's code, so it throws there and then instead of becoming an error for the user to retry. Jumping to the step you're already on moves nothing and runs no hooks.

```source packages/core/src/index.ts PathEngine.goToOp
```

The difference between the two is the `checked` flag:

- **`goToStep()`** asks nothing. It runs `onLeave` and `onEnter`, but no guard.
- **`goToStepChecked()`** asks the guard of the step being *left*: `canMoveNext` when going forward, `canMovePrevious` when going back.

Neither asks `shouldSkip`. The app named a step, so that's where the user goes, even if an earlier move had skipped it. `jumpTo` puts such a step back among the visible ones:

```source packages/core/src/index.ts PathEngine.jumpTo
```

```example jumps
```

Look at the second line. The jump to `pay` passed over `address`, whose own guard always says no. **A checked jump checks one guard, not every guard on the way.** If a step must not be skipped by jumping, the app has to make sure of that, for example by offering links only to steps already visited.

`validateOnLeave` is there for tabbed forms, where nobody presses Next. It records the step being left as attempted, so that its errors are showing when the user comes back.

## Choices

Sometimes one position in the flow can be one of several forms. A `StepChoice` holds them all, and a `select` function picks one:

```source packages/core/src/index.ts PathEngine.cacheResolvedChoiceStep
```

The choice is made **when the step is entered**, and remembered in `resolvedChoiceStep`. It isn't made again while the user is there:

```example choice
```

The second line is the important one. The data now says "company", but the user is still looking at the form for a person. Swapping the form under them as they type would be worse than waiting until they next arrive.

The snapshot has both ids. `stepId` is the position in the flow, `details`, which progress and jumps use. `formId` is the form that was chosen, which is what a shell renders.

Everything else in the engine wants to know "which step's guards and hooks apply here?" and asks `getEffectiveStep`:

```source packages/core/src/index.ts PathEngine.getEffectiveStep
```

Normally that's the remembered choice, or the plain step. The rest is for the case where nothing was remembered, such as when entering the step failed, or a restore couldn't choose. `select` is the app's own code, and may throw. If that happened inside `snapshot()`, a bug in one step would stop the whole screen from drawing. So here the engine settles for the first form in the list, while *entering* the step stays strict and reports a proper error. So does moving forward from it, which uses `requireEffectiveStep`: a stand-in form's guard must not decide whether the user may go on.

Only the choice itself can be skipped. A `shouldSkip` on one of the forms inside it is never asked.

## What you can rely on

- Back never validates fields. Only `canMovePrevious` can stop it.
- Skips are decided afresh each time the user moves past a step.
- `goToStep()` asks nothing, and `goToStepChecked()` asks one guard.
- A choice is made on entry and stays put until the step is entered again.
