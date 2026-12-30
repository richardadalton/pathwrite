# Chapter 2: Adapters and PathShell

Chapter 1 introduced the three-layer model: definition, engine, snapshot. This chapter explains how adapters bridge that engine to your framework, how to use `PathShell` as a ready-made UI shell, and how to write your own adapter if you are working in a framework that does not yet have one.

---

## What an adapter does

An adapter is a thin wrapper that connects a `PathEngine` to a framework's reactive system. The entire job of every adapter can be expressed in about ten lines of pseudocode:

```
function usePath(options):
  engine = options.engine ?? new PathEngine()

  reactiveSnapshot = framework.createReactiveSlot(engine.snapshot())

  unsubscribe = engine.subscribe(event => {
    reactiveSnapshot.set(engine.snapshot())
  })

  framework.onCleanup(() => unsubscribe())

  return { snapshot: reactiveSnapshot, start, next, previous, ... }
```

That is the entire implementation. The "reactive slot" is different in each framework — a `shallowRef` in Vue, a `$state` rune in Svelte, a `createSignal` in Solid — but the pattern is identical. All action methods (`start`, `next`, `previous`, `setData`, and so on) delegate directly to `PathEngine` without any transformation.

| Adapter | Reactive primitive | Cleanup hook |
|---|---|---|
| `@daltonr/pathwrite-react` | `useSyncExternalStore` | `useEffect` return |
| `@daltonr/pathwrite-vue` | `shallowRef` | `onScopeDispose` |
| `@daltonr/pathwrite-angular` | `BehaviorSubject` + Signal | `ngOnDestroy` |
| `@daltonr/pathwrite-svelte` | `$state` rune | `onDestroy` |
| `@daltonr/pathwrite-solid` | `createSignal` | `onCleanup` |
| `@daltonr/pathwrite-react-native` | `useSyncExternalStore` | `useEffect` return |

The implication of this design is important: the adapters do not add behavior. They do not change when state updates, they do not filter events, and they do not own the engine lifecycle when you pass an external engine. If something is not working, check the engine first — the adapter is almost never the source of a bug.

---

## usePath — the framework composable

Each adapter exports a `usePath` function (or `PathFacade` in Angular). In the simplest case you call it with no arguments and it creates and owns a `PathEngine` internally:

```tsx
// React
const { snapshot, start, next, previous, setData } = usePath();

// Vue
const { snapshot, start, next, previous, setData } = usePath();

// Svelte (inside <script lang="ts">)
const { snapshot, start, next, previous, setData } = usePath();

// Solid
const { snapshot, start, next, previous, setData } = usePath();
```

The `snapshot` value is the framework's reactive equivalent of `PathSnapshot | null`. It is `null` when no path is active and a full `PathSnapshot` object when one is running.

### usePath options

`usePath` accepts an optional options object with two properties:

```typescript
usePath({
  engine,                                   // use an engine you manage yourself
  onEvent: (event) => console.log(event.type), // subscribe to every engine event
});
```

**`engine`** — When you provide an external engine (for example, the `engine` returned by `restoreOrStart()` from `@daltonr/pathwrite-store`), `usePath` subscribes to it instead of creating its own. The snapshot is seeded immediately from the engine's current state, so a restored engine appears populated from the first render. The caller owns the engine's lifecycle — `usePath` will not call `start()` or `cancel()` on it automatically.

**`onEvent`** — Called for every engine event: `stateChanged`, `completed`, `cancelled`, `resumed`, `suspended`. Useful for analytics, side-effects, or driving other parts of your application in response to path lifecycle changes. The callback identity can change between renders without causing a re-subscribe — adapters keep it current via a ref internally.

### The action methods

All action methods on the return value delegate directly to `PathEngine`. They all return promises (`Promise<void>`), because the engine processes each action asynchronously to support async guards and hooks. In React, the promise resolves after the engine has emitted its resulting event and React has re-rendered; in Svelte and Solid you can `await` them in event handlers.

```typescript
start(path, initialData)     // start or restart a path
startSubPath(path, initialData, meta)  // push a sub-path
next()                       // advance one step (or complete on the last step)
previous()                   // go back one step
cancel()                     // cancel the active path
goToStep(stepId, options)    // jump directly to a step (bypasses guards); pass { validateOnLeave: true } to mark the departing step as attempted
goToStepChecked(stepId, options)   // jump directly, checking guards first
setData(key, value)          // update a data field
resetStep()                  // reset current step data to step-entry state
restart()                    // cancel and restart with the same definition/data
retry()                      // re-issue the navigation that set snapshot.error
suspend()                    // pause with intent to return
validate()                   // trigger inline validation without navigating
```

---

## PathShell — the default UI shell

Every adapter ships an optional `PathShell` component. It is a ready-made UI that renders a progress indicator, the current step's content, validation messages, and a navigation footer. You do not have to use it — but it saves significant boilerplate for the common case.

### The steps map

The core `PathShell` prop is `steps`: a record of step content keyed `"pathId:stepId"`. The shell renders the entry for `` `${snapshot.pathId}:${snapshot.formId ?? snapshot.stepId}` ``:

- `pathId` is the `id` of the path the active step belongs to — a sub-path's own id while it runs. Sub-path steps go in the same map as the parent's.
- For a [`StepChoice`](03-defining-paths.md#stepchoice--variant-forms), `stepId` is the selected inner step's id (`formId`), never the choice's own id.

```tsx
// React — myPath.id is "signup"
<PathShell
  path={myPath}
  steps={{
    "signup:details": <DetailsStep />,
    "signup:review":  <ReviewStep />,
    "signup:confirm": <ConfirmStep />,
  }}
/>
```

In frameworks with function-based rendering (Solid), steps are render functions:

```tsx
// Solid
<PathShell
  path={myPath}
  steps={{
    "signup:details": () => <DetailsStep />,
    "signup:review":  () => <ReviewStep />,
  }}
/>
```

In Vue, each step is a named slot (`<template #signup:details>`); in Angular, an `<ng-template pwStep="signup:details">`. In Svelte the shell takes a `steps` record of components (`{ "signup:details": Details }`), while `header`, `footer` and `completion` remain snippets. The key rule is the same in every adapter. See the framework-specific getting-started guide for the exact syntax.

### Core props

| Prop | Type | Default | Description |
|---|---|---|---|
| `path` | `PathDefinition` | required | The path definition to drive. |
| `steps` | `Record<string, ...>` | required | Step content keyed `"pathId:stepId"`, including sub-path steps. |
| `initialData` | `PathData` | `{}` | Initial data passed to `engine.start()` when the shell starts its path; not used when it restores one under `restoreKey`. |
| `restoreKey` | `string` | — | Keep this shell's state in the nearest outer `PathShell`'s data under this key, as `{ data, serializedState }` (`RestoreKeyValue`), updated on every change. On remount the shell restores from `serializedState`: same step, data and attempted state, and no `onEnter` / `onLeave` re-runs. An open sub-path is reopened too, if the path lists it in `subPaths`. The outer path reads inner values from `data[restoreKey].data`. Without usable stored state (none yet, a value written before 0.13, or a definition the state no longer fits), the shell starts afresh from `initialData`. No-op on a shell with no outer `PathShell`. |
| `autoStart` | `boolean` | `true` | Start the path automatically on mount. Set to `false` to show the empty state and let the user trigger start explicitly. |
| `engine` | `PathEngine` | — | An externally-managed engine. When provided, `PathShell` skips its own `start()` call. Use with persistence. |

### Event props

| Prop | Type | Description |
|---|---|---|
| `onComplete` | `(data) => void` | Called when the path reaches its last step and `next()` succeeds. Receives the final data object. |
| `onCancel` | `(data) => void` | Called when the path is cancelled. Receives the data at time of cancellation. |
| `onEvent` | `(event) => void` | Called for every engine event. Forwarded to `usePath` internally. |

### Labels

Every text the shell writes itself is in one `labels` prop. Pass the ones to change:

```tsx
<PathShell path={myPath} steps={mySteps} labels={{ next: "Continue", complete: "Send", loading: "Sending…" }} />
```

The rest stay in English. To translate the shell, pass them all. The type is `ShellLabels`, which every adapter exports.

| Label | Default | Where |
|---|---|---|
| `back` | `"Previous"` | The button that goes back a step. |
| `next` | `"Next"` | The button that goes on. |
| `complete` | `"Complete"` | The same button on the last step. |
| `loading` | none | The same button while a navigation is under way. Without it, the button keeps its text and shows a spinner; React Native shows only the spinner. |
| `cancel` | `"Cancel"` | The button that cancels the path. |
| `keep`, `discard` | `"Keep"`, `"Discard"` | The two answers when a cancel needs confirming. See [Confirming a cancel](#confirming-a-cancel). |
| `noActivePath`, `start` | `"No active path."`, `"Start"` | The empty state, and its button. |
| `allDone`, `startOver` | `"All done."`, `"Start over"` | The built-in completion panel, and its button. |
| `errorTitle` | `"Something went wrong."` | The error panel. |
| `errorTitleRepeated` | `"Still having trouble."` | Its title once trying again has failed too. |
| `errorMessage` | [`errorPhaseMessage`](../reference/core-api.md#errorphasemessagephase) | `(phase) => string`: what failed. The error's own message follows it. |
| `retry` | `"Try again"` | The error panel's button. |
| `fieldName` | [`formatFieldKey`](../reference/core-api.md#formatfieldkeykey) | `(key) => string`: a field's name in the list of errors and warnings. |
| `working` | `"Working, please wait"` | React Native: read out while the Next button shows only a spinner. |
| `step` | `"Step 2 of 5, current"` | React Native: `(number, total, status?) => string`, read out for a progress dot, and without a status for the whole bar. |

**Different labels for a sub-path or a step.** Pass a function. It is called with the snapshot, or with `null` while no path is running, and returns the labels to change:

```tsx
<PathShell
  path={myPath}
  steps={mySteps}
  labels={(snapshot) =>
    snapshot && snapshot.nestingLevel > 0
      ? { next: snapshot.isLastStep ? "Save" : "Continue", cancel: "Close" }
      : { next: "Continue", complete: "Send claim" }
  }
/>
```

The last step of a sub-path uses `next`, because the main path goes on after it. The type of the prop is `ShellLabelsProp`.

Titles, validation messages and the `confirmCancel` question come from your path, so translate them there. A shell inside another shell's step does not take the outer one's labels: pass them to both.

### Layout and visibility props

| Prop | Type | Default | Description |
|---|---|---|---|
| `hideCancel` | `boolean` | `false` | Hide the Cancel button entirely. |
| `hideProgress` | `boolean` | `false` | Hide the progress header. Also hidden automatically for single-step paths. |
| `hideFooter` | `boolean` | `false` | Hide the footer (navigation buttons). The async error panel is still shown regardless. |
| `layout` | `"auto" \| "wizard" \| "form" \| "tabs"` | `"auto"` | `"wizard"`: Back on left, Cancel+Submit on right. `"form"`: Cancel on left, Submit on right, no Back button. `"tabs"`: No progress header, no footer. Use for tabbed interfaces with a custom tab bar inside the step body. `"auto"`: uses form for single-step paths, wizard otherwise. |
| `progressLayout` | `"merged" \| "split" \| "rootOnly" \| "activeOnly"` | `"merged"` | Controls how root and sub-path progress bars are arranged when a sub-path is active. See Chapter 6 (Sub-paths). |

### Validation props

| Prop | Type | Default | Description |
|---|---|---|---|
| `validationDisplay` | `"summary" \| "inline" \| "both"` | `"summary"` | `"summary"`: shell renders a labeled error list below the step body after Next is clicked. `"inline"`: suppress the summary — handle errors, warnings and `blockingError` inside your step component instead. `"both"`: render both. |
| `validateWhen` | `boolean` | `false` | While `true` (including already at mount), the shell's summary and its steps show errors before the user attempts Next; step components read `usePathContext().showErrors`. Bind to the outer snapshot's `hasAttemptedNext` when this shell is nested inside a step of an outer shell. It does not change the engine. |

### Services prop

| Prop | Type | Description |
|---|---|---|
| `services` | `object` | An object passed through context to all step components. Access it via `usePathContext<TData, TServices>()`. Intended for the same services object passed to the path factory. |

---

## Customising PathShell

### Replacing the header

The `renderHeader` prop replaces the entire progress area with your own component:

```tsx
<PathShell
  path={myPath}
  steps={mySteps}
  renderHeader={(snapshot) => (
    <MyProgressBar
      current={snapshot.stepIndex}
      total={snapshot.stepCount}
      label={snapshot.steps[snapshot.stepIndex]?.title}
    />
  )}
/>
```

The render prop receives the full `PathSnapshot`, so you have access to every property — step titles, the `progress` float (0–1), step statuses, etc.

It is the only progress the shell shows. While a sub-path is open the shell adds no root bar of its own, whatever `progressLayout` says, so use `snapshot.rootProgress` if you want one. It is also called once more with the finished snapshot, above the completion panel; return nothing when `snapshot.status` is `"completed"` to leave it out there.

### Replacing the footer

The `renderFooter` prop replaces the entire navigation footer. It receives both the snapshot and an `actions` object with all navigation methods:

```tsx
<PathShell
  path={myPath}
  steps={mySteps}
  renderFooter={(snapshot, actions) => (
    <div className="my-footer">
      {!snapshot.isFirstStep && (
        <button onClick={actions.previous}>← Back</button>
      )}
      <button
        onClick={actions.next}
        disabled={snapshot.pending !== null}
      >
        {snapshot.isLastStep && snapshot.nestingLevel === 0 ? "Submit" : "Continue →"}
      </button>
    </div>
  )}
/>
```

`PathShellActions` contains: `next`, `previous`, `cancel`, `goToStep`, `goToStepChecked`, `setData`, `restart`, `retry`, `suspend`.

### Confirming a cancel

Cancel is immediate by default. To ask first, give the path a question:

```typescript
const applicationPath: PathDefinition = {
  id: "application",
  confirmCancel: "Discard this application?",
  steps: [ /* ... */ ],
};
```

Pressing the shell's Cancel button now swaps the footer for the question, with two buttons. **Keep** brings the footer back, and so does Escape on the web. **Discard** cancels the path. The step stays on screen and can still be edited. Rename the buttons with the `keep` and `discard` [labels](#labels).

A sub-path needs a `confirmCancel` of its own; without one, its Cancel returns to the parent at once.

A question is about one run of one path. If that run ends, a sub-path opens on top of it or a navigation fails, the question goes away as if the user had pressed Keep.

**Using your own dialog.** Pass `confirm` to replace the panel. It gets the question and the snapshot, and returns `true` to cancel, or a promise of it:

```tsx
<PathShell path={applicationPath} steps={mySteps} confirm={(message) => window.confirm(message)} />
```

If the path can end while your dialog is open, closing the dialog is up to you. A late "yes" is ignored, so it can never cancel a different path.

**Your own Cancel buttons do not ask.** Only the shell's button does. A `cancel` you call yourself, from a step, a custom footer or `usePath()`, cancels at once, and so does Back on the first step of a sub-path. To ask the path's question from a button of your own, call `confirmThenCancel`, which every adapter exports:

```tsx
import { confirmThenCancel } from "@daltonr/pathwrite-react";

<button onClick={() => confirmThenCancel(engine, (message) => window.confirm(message))}>Cancel</button>
```

### Inline validation

When you want to render field errors inside your step components rather than in a shell-level summary, set `validationDisplay="inline"` and read `snapshot.fieldErrors` directly. The shell then leaves out all of its messages, including warnings and `snapshot.blockingError`, the reason a guard gave for refusing. If any guard gives one, show it too, or pressing Next will appear to do nothing.

```tsx
// Shell suppresses its own summary
<PathShell path={myPath} steps={mySteps} validationDisplay="inline" />

// Step component reads errors from context
function EmailStep() {
  const { snapshot, setData } = usePathContext<MyData>();
  const error = snapshot.fieldErrors["email"];
  return (
    <div>
      <input
        value={snapshot.data.email}
        onChange={e => setData("email", e.target.value)}
        aria-invalid={!!error}
      />
      {error && <span className="error">{error}</span>}
    </div>
  );
}
```

### Screen readers

`PathShell` announces its own messages. On the web, the validation summary, the blocking error and the error panel are `role="alert"`, warnings are in a polite `role="status"` region, and the progress steps are a list whose current step has `aria-current="step"`.

On React Native, Android reads the same messages from live regions. iOS has none, so the shell asks VoiceOver to read a message when it appears, and reads every error again each time Next is refused.

What you render yourself is yours to announce. With `validationDisplay="inline"`, give the message `role="alert"` and connect it to its input with `aria-describedby`. A custom header should mark its current step with `aria-current="step"`.

### Keyboard focus

A browser takes focus from a button that is disabled or removed, and the footer's buttons are disabled during every navigation. So the web shells put focus back:

- **After a move,** on the new step's container, which is labelled with the step's `title`. A screen reader reads the title, and the next Tab reaches the first field. Give every step a title.
- **After a refusal,** on the button that was pressed.
- **After a failure,** on "Try again".
- **After completing,** on the completion panel.

Focus is left alone if the step takes it for a field of its own as it mounts, if it is in your custom header or elsewhere on the page, and until the user has been in the shell. So nothing moves when the page loads. If your step focuses a field, do it as the step mounts; HTML's `autofocus` attribute works only on page load.

The supplied stylesheet hides the outline of a focused container, since it is not a control. With styles of your own, add `.pw-shell__body:focus { outline: none; }`.

React Native has no keyboard focus to keep, and the shell does not move the screen reader's focus there.

### Styling

`PathShell` renders a predictable class hierarchy that you can target with CSS. Import the default stylesheet and override what you need:

```css
@import "@daltonr/pathwrite-react/styles.css";

/* Override the current step indicator colour */
.pw-shell__step--current .pw-shell__step-dot {
  background: var(--brand-color);
}

/* Override the progress bar fill */
.pw-shell__track-fill {
  background: var(--brand-color);
}

/* Override button shapes */
.pw-shell__btn--next {
  border-radius: 24px;
  padding: 0.75rem 2rem;
}
```

Key class names:

| Class | Element |
|---|---|
| `.pw-shell` | Root container |
| `.pw-shell__header` | Progress indicator |
| `.pw-shell__steps` | Step dot row |
| `.pw-shell__step--upcoming` / `--current` / `--completed` | Individual step states (mirrors `snapshot.steps[i].status`) |
| `.pw-shell__step-dot` | Numbered circle |
| `.pw-shell__step-label` | Step title |
| `.pw-shell__track` | Progress track bar |
| `.pw-shell__track-fill` | Track fill (width driven by `snapshot.progress`) |
| `.pw-shell__body` | Step content area |
| `.pw-shell__validation` | Validation error list |
| `.pw-shell__footer` | Navigation footer |
| `.pw-shell__footer-left` / `--right` | Footer halves |
| `.pw-shell__btn--back` / `--next` / `--cancel` | Navigation buttons |
| `.pw-shell__btn--loading` | Added to Next button during async operations |
| `.pw-shell__error` | Async error panel |
| `.pw-shell__confirm` | Keep / Discard panel, shown in place of the footer; see [Confirming a cancel](#confirming-a-cancel) |
| `.pw-shell__empty` | Pre-start empty state |

---

## usePathContext — accessing the path from step components

When a step component needs access to the path — to read data, call `setData`, or read `fieldErrors` — it calls `usePathContext()`. This hook reads from the context provided by the enclosing `PathShell` (or `PathProvider` in React).

```tsx
// React / Solid
function DetailsStep() {
  const { snapshot, setData } = usePathContext<HiringData>();
  return (
    <input
      value={snapshot.data.name}
      onChange={e => setData("name", e.target.value)}
    />
  );
}
```

`usePathContext` accepts two type parameters:

- `TData` — narrows `snapshot.data` to your data type
- `TServices` — types the `services` value

```tsx
function OfficeStep() {
  const { snapshot, setData, services } = usePathContext<HiringData, HiringServices>();
  // services is typed as HiringServices
  const offices = services.listOffices();
  ...
}
```

`usePathContext` throws at runtime if called outside of a `PathShell` or `PathProvider`. This is intentional — it is a programming error that should be caught during development, not silently produce a null value.

`usePathContext()` also returns `showErrors`: whether to show field errors now. It is true once the user has attempted Next on the step, after `validate()`, or while the shell's `validateWhen` prop is true. Gate inline errors on `showErrors` rather than on `snapshot.hasAttemptedNext`, so a step inside a nested shell shows its errors when the outer step is attempted. (Vue: a computed ref; Solid, Angular: call it.)

### When you do not want PathShell

If you want full control over rendering, use `usePath` directly and skip `PathShell` entirely. You get all the same reactive state and action methods; you just build the UI yourself:

```tsx
function MyWizard() {
  const { snapshot, start, next, previous, setData } = usePath<MyData>();

  useEffect(() => { start(myPath, { name: "" }); }, []);

  if (!snapshot) return <p>Loading...</p>;

  return (
    <div>
      <p>Step {snapshot.stepIndex + 1} of {snapshot.stepCount}</p>
      {/* render your step content */}
      <button onClick={previous} disabled={snapshot.isFirstStep}>Back</button>
      <button onClick={next}>
        {snapshot.isLastStep && snapshot.nestingLevel === 0 ? "Submit" : "Next"}
      </button>
    </div>
  );
}
```

This is the right choice when:
- You are using a component library (shadcn, Ant Design, Radix) and do not want to override shell CSS
- The flow has unusual navigation (tabbed layout, sidebar, slide-over panel)
- You need tight control over animation and transition timing

---

## Writing your own adapter

If you are working in a framework without an official adapter — Qwik, Preact, Alpine, or a hypothetical future framework — you can write one in about 30 lines. The minimum viable adapter has three parts:

**1. Create or accept an engine**

```typescript
export function usePath<TData extends PathData = PathData>(options?: {
  engine?: PathEngine<TData>;
  onEvent?: (event: PathEvent<TData>) => void;
}) {
  const engine = options?.engine ?? new PathEngine<TData>();
  ...
}
```

**2. Sync the engine to a reactive slot**

The exact API differs per framework. The invariants are always the same:
- On every event: write the event's `snapshot` into the reactive slot, or `engine.snapshot()` if the event has none. That is `null` once there is no path, and a finished path that stays on screen keeps its snapshot
- Return an `unsubscribe` function and call it during component teardown

```typescript
// Pseudocode — replace with your framework's reactive API
const [snapshot, setSnapshot] = framework.createSignal(engine.snapshot());

const unsubscribe = engine.subscribe(event => {
  setSnapshot("snapshot" in event ? event.snapshot : engine.snapshot());
  options?.onEvent?.(event);
});

framework.onCleanup(unsubscribe);
```

**3. Return the action surface**

All actions delegate directly to the engine. No transformation needed.

```typescript
return {
  snapshot,
  start:           (path: PathDefinition, data?: PathData) => engine.start(path, data),
  next:            ()           => engine.next(),
  previous:        ()           => engine.previous(),
  cancel:          ()           => engine.cancel(),
  goToStep:        (id: string) => engine.goToStep(id),
  goToStepChecked: (id: string) => engine.goToStepChecked(id),
  setData:         (key: string, value: unknown) => engine.setData(key, value),
  restart:         ()           => engine.restart(),
  retry:           ()           => engine.retry(),
  suspend:         ()           => engine.suspend(),
  validate:        ()           => engine.validate(),
};
```

That is a complete, functional adapter. If you want to publish it, look at the existing adapter package structures in `packages/` — each one has a `package.json` declaring `solid-js` (or `react`, `vue`, etc.) as a peer dependency and re-exporting the core types for consumer convenience.

### Testing your adapter

Write tests against the engine directly (not the adapter) for business logic. For adapter-specific behaviour — that the reactive slot updates when the engine fires, that the subscription is torn down on cleanup — follow the patterns in `packages/solid-adapter/test/use-path.test.ts`. The key ingredients:

1. Run tests in a reactive root (`createRoot` in Solid, a component wrapper in React/Vue/Svelte)
2. Verify that reading `snapshot` after engine actions returns the expected value
3. Verify that `unsubscribes` after the root is disposed — drive the engine externally and assert the snapshot no longer updates

---

Chapter 3 covers the full `PathDefinition` API — the complete set of step properties, validation hooks, lifecycle callbacks, and the `StepChoice` pattern.

© 2026 Devjoy Ltd. MIT License.
