# 4. Starting, and starting again

Chapters 2 and 3 took a running path for granted. This one covers how it gets running, which is harder than it sounds. A navigation always has somewhere safe to fall back to: the step you were on. A path that's just starting has nowhere.

## Two ways in

```source packages/core/src/index.ts PathEngine.start
```

```source packages/core/src/index.ts PathEngine.restart
```

They're nearly the same. `start()` remembers the path and the data it was given, and `restart()` uses what was remembered. So restarting goes back to the *original* data, not to an empty form.

`assertPath` comes first. It throws if the definition itself has a mistake in it, such as two steps with the same id, and it does so before anything is touched. A path that was already running carries on as it was. `restart()` doesn't ask again, because the path has been through `start()` already.

Both do their work in two halves: clear away whatever was there, then begin.

## Clearing the way

```source packages/core/src/index.ts PathEngine.teardownForStart
```

The first line is the generation number from chapter 3. Adding one to it is all it takes to abandon a navigation that's still running. The next lines reset everything the engine was tracking.

No hooks run. `start()` doesn't cancel the old path, so `onLeave` and `onCancel` aren't called, and no `cancelled` event is sent. The app asked for a new path, and it already knows the old one is finished with.

Then comes something less obvious. **The old path isn't removed.** If there is one, it stays committed and on screen, marked as busy, until the new path has a first step to show. Finding that step can take time, because `shouldSkip` may need to ask a server. Removing the old path first would leave a gap where `snapshot()` returns `null`, and a shell would flash an empty screen.

```example start-over
```

The first event still shows the old run, on `driver`, with the car filled in. The second shows the new run, already on its first step with the original data. There's nothing in between.

The `runId` in that example is how you tell two runs of the same path apart. Every `ActivePath` gets a new one when it's created:

```source packages/core/src/index.ts PathEngine.newActivePath
```

The last line of `teardownForStart` guards against a subscriber that hears the announcement and calls `start()` itself. That call is the more recent, so it wins, and this one gives up.

## Finding the first step

```source packages/core/src/index.ts PathEngine._startRoot
```

The new path is built to one side, in `active`, and `skipSteps` moves it to the first step that applies. Only then does `install()` put it in place.

What happens next is the special case chapter 1 mentioned. The first step is committed **before** its `onEnter` has run. Everywhere else, `onEnter` has to succeed before the step appears, because until then the previous step can stay on screen. Here there may be no previous step, and a shell needs something to draw.

So the entry becomes a navigation of its own, using the same `_navigate` as everything else, on top of a step that's already showing. That means failure and retry work with no extra code:

```example first-step
```

Before the first event there's no path at all, so `snapshot()` returns `null`. That's why every shell has to cope with `null` for a moment. Then `policy` appears while its hook is still loading. The hook fails, and the user has a step to look at, an error to read and a retry that works.

The cost is that a first step can be on screen before its data has arrived. If your first step relies on something `onEnter` loads, it should check `pending` or allow for the data being missing.

## Two unusual starts

**Every step is skipped.** There's nothing to show, but the path isn't broken. The engine points at the last step, so that a snapshot has something to describe, and completes the path. `onComplete` runs as usual.

**`shouldSkip` throws.** This is the `catch` block above. The engine can't tell whether the step applies, but it has to show something, so it installs the path at that step and hands the error to `_fail`, from chapter 3. The user sees the step with an error, and its `onEnter` hasn't run.

Retrying needs a little code of its own, because the entry navigation above assumes the first step has been found:

```source packages/core/src/index.ts PathEngine.findFirstStepOp
```

It goes back to the beginning and asks every step again. The user may have changed some data since the failure, so an earlier answer might no longer hold.

```example skip-fails
```

The promise from `start()` resolves, even though the start failed. As with `next()`, the failure is in the snapshot, not in a rejection.

## Starting twice

Frameworks sometimes run your setup code twice. In development, React's Strict Mode does it on purpose. So two calls to `start()` in a row have to be harmless:

```example start-twice
```

Room A never gets as far as loading. By the time its turn comes, the generation has moved on. Only B loads, and `nestingLevel` is 0: the second path replaced the first, and wasn't stacked on top of it.

Stacking is a separate request, `startSubPath()`, which has its own chapter later on.

## What you can rely on

- `start()` and `restart()` can be called at any time, however busy the engine is. The latest call wins.
- Neither runs any hooks on the path it replaces.
- Once a path is showing, replacing it never leaves a gap.
- The first step can appear before its `onEnter` has finished.
