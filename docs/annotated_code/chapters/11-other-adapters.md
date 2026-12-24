# 11. The other five adapters

All six adapters do the same thing, with almost the same names. This chapter covers only what's different, which is mostly how each framework notices a change.

| | The snapshot is | You read it with |
|---|---|---|
| React, React Native | a value, new on each render | `snapshot` |
| Vue | a ref | `snapshot.value`, or `snapshot` in a template |
| Svelte | a property on a live object | `path.snapshot` |
| Solid | a function | `snapshot()` |
| Angular | a signal, and an observable | `snapshot()`, or `facade.state$` |

## The same listener

Compare this with React's:

```source packages/vue-adapter/src/index.ts usePath
from: const onEngineEvent
to: let unsubscribe
```

```source packages/solid-adapter/src/index.tsx usePath
from: const onEngineEvent
to: let unsubscribe
```

```source packages/svelte-adapter/src/index.svelte.ts usePath
from: const onEngineEvent
to: let unsubscribe
```

Only the assignment changes. These three subscribe immediately, while the component is being set up, and not after it has been drawn. That's why they don't have to read the engine again, as React does.

The snapshot is held *shallowly* in all of them: `shallowRef` in Vue, `$state.raw` in Svelte. Both frameworks would otherwise wrap every object inside it to watch for changes, and there's nothing to watch. A snapshot is replaced, never altered.

## Vue

The engine shouldn't be wrapped either. If you keep yours in a `ref()` instead of a `shallowRef()`, Vue hands the adapter a wrapped copy. It works, but everything read through it, down to the user's data, comes back wrapped as well. So the adapter takes the wrapper off:

```source packages/vue-adapter/src/index.ts usePath
from: const resolveEngine = 
to: };
```

Step contents are slots named after the step, so `#signup:details` in a template is the same key that React uses in its `steps` object.

## Svelte

`usePath()` returns an object whose `snapshot` is a getter, so this doesn't work:

```ts
const { snapshot } = usePath(); // read once, and never again
```

You have to keep the object and write `path.snapshot`. It's how Svelte 5 works, and the adapter's documentation warns about it.

The odd part of this adapter is how it cleans up:

```source packages/svelte-adapter/src/index.svelte.ts usePath
from: try {
to: /* no component
```

Outside a component, `onDestroy` throws. There's no way to ask first, so the adapter tries it, and if that fails it leaves the caller to call `destroy()`. A step never gets `destroy`, because `usePathContext()` leaves it out. The subscription belongs to the shell.

## Solid

Solid runs a component's function **once**, and afterwards updates only the exact places where a value was read. That's fast, and it makes the shell's usual approach dangerous. If the step were drawn again on each snapshot, each keystroke would replace the text box being typed into, and the user would lose their place after one letter.

So the shell works out an identity for the step, and creates its contents only when that changes:

```source packages/solid-adapter/src/index.tsx PathShell
from: const stepIdentity = createMemo
to: });
```

```source packages/solid-adapter/src/index.tsx PathShell
from: const StepContent: Component
to: return <>{content()}</>;
```

`untrack` means "read this, but don't run again when it changes".

That leaves a problem. A step in Solid is a function that's *given* the snapshot, and it's now called once. The snapshot it was given would never change. So the shell gives it an object that looks like a snapshot, but looks up the current one each time a property is read:

```source packages/solid-adapter/src/index.tsx PathShell
from: const liveSnapshot = new Proxy
to: get: (_target
```

This is the hardest part of any adapter to follow. It's only needed because steps are given the snapshot. If they always asked for it with `usePathContext()`, the proxy could go.

## Angular

Angular's version is a class, `PathFacade`, that you provide to a component and its children. It offers the snapshot twice, because Angular applications use both styles: `state$` for RxJS and `stateSignal` for signals.

```source packages/angular-adapter/src/index.ts PathFacade.connectEngine
```

The two are set one after the other. They always agree by the time anybody else runs, except for an RxJS subscriber that reads the signal.

`syncFormGroup` is the one thing no other adapter has. It copies an Angular form's values into the path whenever the form changes, so you can keep using Angular's own forms:

```source packages/angular-adapter/src/index.ts syncFormGroup
from: function applyValues
to: const subscription
```

It writes every field each time, not just the one that changed. The engine announces each write, so a form of twenty fields makes twenty announcements per keystroke. For most forms you'd never notice.

## React Native

The hook is React's, copied. The shell is new, because there's no HTML on a phone. Two parts of it are worth seeing. First, a label for each progress dot:

```source packages/react-native-adapter/src/index.tsx stepDotLabel
```

Without it, a screen reader reads out a row of loose numbers. Second, an announcement when a panel takes the place of the buttons:

```source packages/react-native-adapter/src/index.tsx PathShell
from: const announcement =
to: }, [announcement]);
```

Android can be told to watch part of the screen for changes, and iOS can't, so on iOS the shell says it out loud.

The web shells do the same job with less. An error is `role="alert"`, which a browser announces as it appears. A warning goes in a `role="status"` region that is always on the page, because a polite region is often ignored if it arrives already filled. The progress steps are a list, and `aria-current="step"` marks the current one. All of that is spoken in the user's own language, so there's nothing to translate. Error messages you draw inside a step are yours to announce.

The markup is tested in all five, but nobody has yet listened to it with a real screen reader.

## What it costs to have six

The hooks are short, and the differences between them are real. The shells are a different matter. Each decides for itself which progress bars to show, how to lay out the footer, and when an error has gone on too long. These aren't framework questions. The answers are the same six times over, typed six times.

They've mostly stayed the same because the tests in the next chapter run against every shell. But they can drift: until this book was written, `progressLayout="rootOnly"` made Svelte hide a header you wrote yourself, and no other shell did. And a mistake in one is usually a mistake in all.

The cancel question shows a better way. Its rules are in the core package, and each shell just draws the result. What `restoreKey` keeps is decided there too. That used to be written out six times, with the same bug in each.

## What you can rely on

- The names, the options and the meaning are the same everywhere. What you learn in one framework carries to the others.
- Each `usePath` (or facade) gives you the engine's own snapshot, unaltered.
- Typing in a step never replaces the element being typed into.
- When a component goes away, its subscription goes too. In Svelte, outside a component, you must call `destroy()`.
