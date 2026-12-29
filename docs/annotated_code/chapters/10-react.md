# 10. The React adapter and its shell

An adapter has one job: make the engine's snapshot into something a framework will draw. Here is a complete one, for a framework that only knows how to print:

```example tiny-adapter
```

Read the snapshot once, then listen. Each event is a reason to draw again. Two kinds carry the new snapshot with them, and for the others the engine is asked. Everything else in an adapter is about fitting this into the framework's habits, and offering a ready-made page to go with it.

## The hook

`usePath()` uses the engine you give it, or makes its own and keeps it for as long as the component lives:

```source packages/react-adapter/src/index.ts usePath
from: const ownEngineRef
to: const engine = 
```

The option is read on every render, so an engine can arrive late. That's common: `restoreOrStart()` is asynchronous, and the component is usually drawn before it finishes.

```source packages/react-adapter/src/index.ts usePath
from: const seededForRef
to: snapshotRef.current = null;
```

This is the first half of the tiny adapter, reading once. It happens during the render rather than in an effect, because a restored path must not flash up as empty first. And it happens once per engine, not once per render, because working out a snapshot runs the step's `fieldErrors`.

```source packages/react-adapter/src/index.ts usePath
from: const subscribe = useCallback(
to: const snapshot = useSyncExternalStore
```

This is the second half. `useSyncExternalStore` is React's own way to connect to something outside it. It wants a way to subscribe, and a way to read the current value that returns the same object until something changes. An engine's `snapshot()` builds a new object each time, so the hook keeps the latest one in a ref and hands that over.

The last line of `subscribe` closes a gap between the two halves. React subscribes after the first drawing, and runs a child's effects before its parent's. If the engine was already running, a step that calls `setData()` in an effect as it appears does so before the hook is listening. Reading the engine again on subscribing picks that change up. The cost is one extra drawing when a component appears over a running engine.

Then come the actions, which are all like this:

```source packages/react-adapter/src/index.ts usePath
from: const next = useCallback
to: const next = useCallback
```

They keep the same identity until the engine changes, so they're safe in a dependency list.

## Reaching the steps

A step component could be anywhere in the tree, so the shell puts the path in a React context, and `usePathContext()` takes it out.

```source packages/react-adapter/src/index.ts usePathContext
from: const ctx = useContext
to: showErrors: errorsShown
```

Its snapshot is typed as never null, which is a promise that `PathShell` and `PathProvider` have to keep: they draw the steps only while there's a path. The types you pass, for the data and the services, are not checked when the program runs. You're telling TypeScript what you know.

```source packages/react-adapter/src/index.ts errorsShown
```

`showErrors` answers a question every step has to ask. Fields are usually wrong when a form first appears, because they're empty, and nobody wants to be told so before they've started. So errors wait until the user has pressed Next, or the app has asked for them.

## One field

```source packages/react-adapter/src/index.ts useField
from: const onChange = useCallback(
to: warning:
```

`useField("email")` gives an input its value, its change handler and its messages. It always gives a string, so it suits text boxes and lists. A number or a checkbox needs a few lines of its own.

`FieldError` shows a field's message beside it, and tells the shell that it has:

```source packages/react-adapter/src/index.ts FieldError
from: useIsomorphicLayoutEffect
to: }, [field, inlineCtx]);
```

The shell normally lists every message at the bottom of the step. A field that has been *claimed* is left out of the list, so the same message isn't shown twice. The claim is made in a layout effect, before the browser paints, or the message would jump from one place to the other.

## The shell

`PathShell` is optional. It draws progress, the current step, messages and buttons, all from the snapshot. You give it the contents of the steps, and this is how it picks one:

```source packages/react-adapter/src/index.ts PathShell
from: const stepContent = snapshot
to: : null;
```

The path's id is part of the key, so a sub-path can have a step with the same name as one of its parent's. A `StepChoice` is shown as whichever step it chose.

The path starts in an effect, once, unless there's already an engine with a path in it:

```source packages/react-adapter/src/index.ts PathShell
from: const startedRef = useRef(false);
to: }, []);
```

After that, the function decides which of four things goes under the step:

```source packages/react-adapter/src/index.ts PathShell
from: snapshot.status === "error" && snapshot.error
to: : null
```

An error comes first, and hides everything else, even a footer of your own. The user can't sensibly press Next while the last press is unresolved. Then your footer, then the question about cancelling, then the ordinary buttons.

The footer hides Back when `isFirstStep` is true, so the shell never offers the kind of Back that would cancel the path (chapter 5). Every footer button is disabled while `pending` isn't null. That isn't needed for safety, because the engine ignores a second Next anyway. It tells the user that the first one was heard.

The error panel changes its tone if trying again doesn't help:

```source packages/react-adapter/src/index.ts defaultErrorPanel
from: const escalated
to: const phaseMsg
```

Its only button is "Try again". It doesn't say whether the user's work is saved, because it can't know. `hasPersistence` means that saving was set up, and a lost connection often stops the saving as well as the submitting.

## Asking before cancelling

Chapter 6 showed `confirmThenCancel()`, which asks a question and cancels only if the answer is yes and the path is still the same one. Something has to show the question. The rules for that are in the engine's package, shared by all the shells:

```source packages/core/src/index.ts createCancelPrompt
```

`ask` puts a question up and returns a promise. `answer` takes it down and settles the promise. `update` takes it down unanswered if the path has moved on underneath it, by finishing, failing or being replaced.

A shell has only to draw the question, and to move the keyboard's focus sensibly:

```source packages/react-adapter/src/index.ts PathShell
from: const kept = useRef(false);
to: }, [asking]);
```

Focus goes to Keep, so that pressing Enter by reflex loses nothing. If the user does keep the path, it goes back to the Cancel button they came from.

## Keeping the user's place

Disabling the buttons has a cost. A browser takes the keyboard's focus away from a button that's disabled, and gives it to nothing. Someone using the keyboard would press Next, and their next Tab would start from somewhere else on the page. Someone using a screen reader would hear nothing at all. So each time a snapshot has been drawn, the shell passes it to another shared helper:

```source packages/core/src/shell-focus.ts createFocusKeeper
from: if (snapshot?.pending) {
to: else focusContainer(container);
```

While a navigation is under way, it only makes a note of the button that lost focus. When the navigation is over, it asks one question: is this a different step? If it is, focus goes to the step's container, which has the step's title as its label, so a screen reader says where the user now is. If it isn't, the step refused or something failed, and focus goes back to the button, or to "Try again" if the error panel has taken its place.

The rest is about when to do nothing. If the user has moved on to something else, or the new step has already focused its own first field, focus isn't lost and so isn't touched.

This is a good arrangement: the decisions in one place, with tests, and only the drawing in the shell. Most of the shell's other decisions, such as which progress bars to show, aren't arranged this way. They're written out again in every adapter, and the next chapter shows what that costs.

## A shell inside a shell

A step can contain a whole `PathShell` of its own, for example a set of tabs. When the user moves on, that shell is removed from the page, and its engine goes with it. With `restoreKey`, it leaves its state behind in the outer path's data:

```source packages/react-adapter/src/index.ts PathShell
from: if (restoreKey && outerCtx) {
to: if (state) void
```

What to keep is decided in the core package, once for all six shells:

```source packages/core/src/index.ts nestedShellState
```

Two things are kept. `serializedState` is for the next shell to start from. `data` is for the outer path's rules to read, so it's always the nested path's own, even while a sub-path is open over it.

It's saving and restoring from chapter 8, with the outer path as the store.

A nested shell can be left in a way that nothing else can. An ordinary sub-path covers its parent, so it has to be finished or cancelled before the parent can move. But the outer Next is still on the page while a sub-path is open in the nested shell, and the user may press it. When they come back, the sub-path has to be reopened as well, and the shell has only its own path's definition. That's what `subPaths` is for. If a sub-path isn't listed there, this is what happens:

```source packages/core/src/index.ts closeUnlistedSubPaths
```

The user goes back to the step that opened it. They lose what they'd entered in the sub-path, and nothing else. `restoreOrStart()` in chapter 9 uses the same function. The developer is warned too, and not only then: `nestedShellState` checks as soon as the sub-path opens, when they're likely to be watching.

The nested path writes to the outer data as soon as it starts, and again whenever the user changes tab. Neither is an edit, so the outer path's `isDirty` ignores them. `setData` counts what a nested shell starts with as part of what the outer step was entered with, and after that only the nested *data* is compared. While a sub-path is open in the nested shell, `isDirty` is true, because what's typed there isn't in that data yet.

## What you can rely on

- The hook never invents state. What it gives you is a snapshot the engine made.
- An engine that arrives late, or is swapped for another, is picked up.
- Inside `PathShell` or `PathProvider`, `usePathContext().snapshot` is never null.
- Actions keep their identity until the engine changes.
- The shell's own Cancel button asks first if the path says to. A `cancel()` you call yourself doesn't.
