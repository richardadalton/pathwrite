# 6. Sub-paths, and how paths end

"Add a driver" in the middle of an insurance quote is a small flow of its own. It has its own steps and data, and when it's finished the quote carries on. This chapter covers that, and then all the ways that a path can end.

## Opening one

```source packages/core/src/index.ts PathEngine.startSubPath
```

```source packages/core/src/index.ts PathEngine.startSubPathOp
```

The parent goes onto the draft's stack, and a new path takes its place. The rest is familiar: find the first step, enter it, commit. `assertPath` checks the definition for mistakes first, as `start()` does. A sub-path that the parent lists in `subPaths` was already checked with the parent, but `startSubPath()` can open any path.

This is a better start than chapter 4's. Here there *is* something to fall back on, so the whole thing is one ordinary transaction. The parent stays on screen until the sub-path's first `onEnter` has succeeded, and if it fails, the sub-path was never opened.

`meta` is a note from the parent to itself. A list of drivers opens the same sub-path for every row, and needs to know which row to update afterwards. The engine keeps the note with the *parent* and hands it back at the end.

## Finishing

When any path runs off its last step, it ends up here:

```source packages/core/src/index.ts PathEngine.completeOp
```

For a sub-path, the first half runs. The parent's `onSubPathComplete` gets the finished data and decides what to keep. **The sub-path's data isn't merged into the parent for you.** Whatever the hook returns is the patch, and if there's no hook, the data is gone.

The parent resumes on the same step it was on. Its `onEnter` doesn't run again, because the user never left it.

```example sub-path
```

The two endings are easy to compare. Finishing calls `onSubPathComplete`, and backing out calls `onSubPathCancel`. Both announce an ordinary change, with the cause `next` or `cancel`. Finishing adds a `resumed` event, which says which sub-path it was.

```source packages/core/src/index.ts PathEngine.cancelSubPathOp
```

All of this happens on the draft, stack included. If `onSubPathComplete` throws because a server is down, the user is still on the sub-path's last step with everything they typed, and can try again.

A sub-path's own `onComplete` and `onCancel` are never called. Those belong to top-level paths. A sub-path answers to its parent.

## Completing the whole thing

For a top-level path, the second half of `completeOp` runs `onComplete`, which is usually where the app submits.

`onComplete` can answer in three ways. If it returns nothing, the path is complete. If it throws, the submission didn't get through, and trying again may help. And if it returns `{ allowed: false, reason }`, the server has said no, and trying again won't change that. This is treated exactly as a refusal by `canMoveNext`: the draft is dropped, and the user stays on the last step with the reason, free to go back and correct it.

If the path is complete, `commit` decides what's left on screen:

```source packages/core/src/index.ts PathEngine.commit
from: case "completed":
to: this.flushSettled();
```

- **`stayOnFinal`**, the default, keeps the path with the status `completed`, so a shell has something to say "All done" with.
- **`reset`** starts again straight away, for a kiosk or repeated data entry.
- **`dismiss`** removes the path, for apps that move to another page.

Before `onComplete` runs, the position is moved back from "past the end" to the last step the user actually saw. Otherwise a failed submission would have no step to show its error on.

## Cancelling

```source packages/core/src/index.ts PathEngine.cancel
```

```source packages/core/src/index.ts PathEngine.cancelTopLevel
```

Cancelling a sub-path is a navigation like any other. Cancelling a top-level path isn't. There's nothing to fall back to and nothing to protect, so the path is simply removed, the event is sent, and then `onCancel` runs. If `onCancel` fails, the path has already gone and there's no snapshot to put an error in. So this is one of the few places where the failure comes back as a rejected promise.

## Asking first

A path can carry a question, `confirmCancel: "Discard this claim?"`. The engine never asks it. `cancel()` always cancels. Asking is a job for the interface, but getting it right is fiddly enough to be shared:

```source packages/core/src/index.ts confirmThenCancel
```

The trouble is time. Between the question and the answer, anything can happen: the path may finish, start over or open a sub-path. A "yes" to discarding one claim must not discard another. So the answer counts only if the `runId` is still the one that was asked about.

```example confirm-cancel
```

The first "yes" arrived after someone had started over. It was about a run that no longer exists, so the new one is left alone.

The map of open questions makes sure that a double-click on Cancel shows one dialog, not two.

## What you can rely on

- A parent stays exactly as it was until its sub-path has finished or been cancelled successfully.
- A sub-path's data reaches the parent only through the parent's hook.
- `cancel()` never asks. `confirmThenCancel()` does, and a late answer can't cancel the wrong run.
