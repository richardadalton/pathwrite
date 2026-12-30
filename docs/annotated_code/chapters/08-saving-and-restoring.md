# 8. Saving and restoring

People close tabs halfway through forms. The engine doesn't save anything itself, but it can turn everything it knows into a plain object and later pick up from it. The next chapter covers where that object goes.

## Out

```source packages/core/src/index.ts PathEngine.exportState
```

This is an `ActivePath` made fit for JSON. Sets become arrays, the stack is included, and definitions are replaced by their ids, because functions can't be saved.

What's *left out* tells you more:

- **`pending`.** Only committed state is exported. If you save in the middle of a navigation, you save the step the user can see.
- **The error and its retry.** The retry is a function, and can't be written down.
- **The chosen form of a `StepChoice`.** It can be worked out again from the data.
- **`runId`.** A restored path counts as a new run.

The data is copied only one level deep, and nothing checks that it will survive JSON. A `Date` in the data comes back as a string, and a `File` doesn't come back at all. Keep plain values in the data, and convert at the edges.

## In

Restoring starts with doubt. The saved state may be a year old, from a version of the path with different steps, or edited by hand.

```source packages/core/src/index.ts PathEngine.fromState
from: if (state.version !== 2)
to: const index
```

`fromState` takes the state and a map of definitions, since the state has only their ids. A path can list the sub-paths it opens, in `subPaths`, and `withSubPaths` adds those to the map, however deep they go. An unknown version is refused, and so is a path id that isn't found.

In memory the position is a number. In a saved state it's the *id* of the step, because the number would point at another step as soon as someone added one in front of it. Finding the place again is a small function:

```source packages/core/src/index.ts findSavedPosition
```

If the step has been removed, the user goes back, to the nearest step they had visited. Going back costs them a click on something they've already filled in. Going forward could take them past a step whose rules never ran. A step they never visited isn't a candidate, since it was probably skipped for a reason.

What this can't do is notice a *new* step in front of the user. They stay where they were and never see it. The engine has no way to know whether that matters, so the guide tells workflow authors what to do about it.

Then the paths are rebuilt, from the root upwards:

```source packages/core/src/index.ts PathEngine.fromState
from: paths.push({
to: engine._blockingError =
```

The loop stops early if a step that had opened a sub-path is gone. Its `onSubPathComplete` went with it, so there would be nobody to take the result.

The `??` fallbacks are for states written by hand or by a test, which may leave those fields out.

Notice the status. A saved error comes back as `idle`. The user is on the same step with the same data, and if it was Next that failed, pressing it again does what "Try again" would have done.

```example save-and-restore
```

The restored engine knows that `injuries` was skipped, so it says "2 of 3" straight away without asking. It knows that the user has tried to leave `photos`. And it can still start over with the original data, because that was saved as well.

No hooks run during a restore. `onEnter` already ran when the user arrived at the step, and its results are in the data. If a step also needs something that *isn't* in the data, such as an open connection, it needs another way to get it.

The last thing `fromState` does is choose the form again for any `StepChoice`:

```source packages/core/src/index.ts PathEngine.fromState
from: for (const path of paths) engine
to: return engine;
```

`getEffectiveStep` never throws. `select` might depend on something that hasn't loaded yet, and that's no reason to refuse good saved data. If so, the choice is tried again when it's next needed. If it still can't be made when the user presses Next, Next fails and can be retried.

## Pausing

```source packages/core/src/index.ts PathEngine.suspend
```

`suspend()` sounds like part of this chapter, but it does very little. It clears any error and sends a `suspended` event, so that the app can close the window. It doesn't save, and it doesn't stop the engine. Saving is whatever the app has attached as an observer, and coming back is an ordinary restore.

## What you can rely on

- An export is always a state the user could see, even in the middle of a navigation.
- Restoring runs no hooks.
- A restored path can go back, start over and carry on as the original could.
- Dates, files and class instances need converting. The engine won't do it.
