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
from: if (state.version !== 1)
to: const clampIndex
```

`fromState` takes the state and a map of definitions, since the state has only their ids. A path can list the sub-paths it opens, in `subPaths`, and `withSubPaths` adds those to the map, however deep they go. An unknown version is refused, and so is a path id that isn't found. An index that's out of range is moved inside it, so that a path that has lost a step still opens somewhere sensible.

The position is saved as a *number*. If you insert a step before it in a later version, people with saved progress will find themselves one step earlier than they were. Nothing can detect that, so when you change a path's shape, consider giving it a new id.

Then the paths are rebuilt. The active one looks like this, and each one on the stack is done in the same way:

```source packages/core/src/index.ts PathEngine.fromState
from: engine.activePath = {
to: engine._blockingError =
```

The `??` fallbacks are for states saved by older versions, which didn't have those fields.

Notice the status. A saved error comes back as `idle`. The user is on the same step with the same data, and if it was Next that failed, pressing it again does what "Try again" would have done.

```example save-and-restore
```

The restored engine knows that `injuries` was skipped, so it says "2 of 3" straight away without asking. It knows that the user has tried to leave `photos`. And it can still start over with the original data, because that was saved as well.

No hooks run during a restore. `onEnter` already ran when the user arrived at the step, and its results are in the data. If a step also needs something that *isn't* in the data, such as an open connection, it needs another way to get it.

The last thing `fromState` does is choose the form again for any `StepChoice`:

```source packages/core/src/index.ts PathEngine.fromState
from: for (const path of [...engine.pathStack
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
