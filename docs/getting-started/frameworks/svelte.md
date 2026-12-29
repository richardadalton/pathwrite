# Getting Started — Svelte

Pathwrite's Svelte adapter uses Svelte 5 runes (`$state`, `$derived`, `$props`) and snippets (`{#snippet}`, `{@render}`). There are no Svelte stores (`writable`, `readable`) — the `$state` rune replaces them entirely. There is no RxJS dependency.

> **Requires Svelte 5.** The adapter does not support Svelte 4 or earlier.

## Installation

```bash
npm install @daltonr/pathwrite-core @daltonr/pathwrite-svelte
```

`@daltonr/pathwrite-core` is a regular dependency of the adapter (not a peer dependency), so it is pulled in automatically. Installing it explicitly, as above, lets you import `PathEngine` and the store helpers from it directly and pin its version alongside the adapter.

---

## `usePath()` — function

Creates an isolated path engine instance. The adapter unsubscribes from the engine when the component is destroyed via `onDestroy` — no manual cleanup needed.

### Options

| Option | Type | Description |
|--------|------|-------------|
| `engine` | `PathEngine` | An externally-managed engine (e.g. from `restoreOrStart()`). When provided, `usePath` subscribes to it instead of creating a new one. The caller owns the engine's lifecycle. |
| `onEvent` | `(event: PathEvent) => void` | Called for every engine event. |

### Return value

| Property | Type | Description |
|----------|------|-------------|
| `snapshot` | `PathSnapshot \| null` | Reactive getter backed by `$state`. Re-evaluates on every state change. `null` when no path is active. |
| `start(definition, data?)` | `Promise<void>` | Start or restart a path. |
| `startSubPath(definition, data?, meta?)` | `Promise<void>` | Push a sub-path. `meta` is returned unchanged to `onSubPathComplete` / `onSubPathCancel` on the parent step. |
| `next()` | `Promise<void>` | Advance one step. Completes the path on the last step. |
| `previous()` | `Promise<void>` | Go back one step. No-op on the first step of a top-level path. |
| `cancel()` | `Promise<void>` | Cancel the active path (or sub-path). |
| `goToStep(stepId)` | `Promise<void>` | Jump directly to a step by ID. Calls `onLeave`/`onEnter`; bypasses guards and `shouldSkip`. |
| `goToStepChecked(stepId)` | `Promise<void>` | Jump to a step by ID, checking the current step's guard first. |
| `setData(key, value)` | `Promise<void>` | Update a single data value. When `TData` is specified, `key` and `value` are type-checked against your data shape. |
| `resetStep()` | `Promise<void>` | Restore the current step's data to what it was when the step was entered. Emits `stateChanged` with cause `"resetStep"`; no hooks run. |
| `restart()` | `Promise<void>` | Tear down any active path (without firing hooks) and restart the root path with the `initialData` from the original `start()`. Takes no arguments; throws if nothing has been started. |
| `retry()` | `Promise<void>` | Re-issue the navigation that set `snapshot.error`, from the start: its guard and hooks run again. Increments `retryCount` on repeated failure. No-op when there is no pending error. |
| `suspend()` | `Promise<void>` | Pause the path with intent to return. Emits `suspended`; all state and data are preserved. |
| `validate()` | `void` | Trigger inline validation on all steps without navigating. Sets `snapshot.hasValidated`. |

### Gotcha — do not destructure `snapshot`

The `snapshot` property is a reactive getter backed by a `$state` rune. Destructuring it captures the current value at that moment and loses reactivity — the variable will never update.

```svelte
<script lang="ts">
  import { usePath } from "@daltonr/pathwrite-svelte";

  const path = usePath();

  // ✅ Reactive — re-evaluates on every state change
  // Access as path.snapshot throughout the template.

  // ❌ Not reactive — captured once at construction time
  // const { snapshot } = usePath();
</script>

{#if path.snapshot}
  <h2>{path.snapshot.stepTitle ?? path.snapshot.stepId}</h2>
{/if}
```

---

## `usePathContext()` — accessing state inside step components

Step components rendered inside `<PathShell>` snippets call `usePathContext()` to access the same engine instance. `<PathShell>` calls `setContext()` internally with a private `Symbol` key; `usePathContext()` calls the matching `getContext()`. The context is the full `usePath()` return type (`PathContext` extends `UsePathReturn`), so `start`, `startSubPath` and `validate` are available to step components too — for example to launch a sub-path from a button inside a step.

```svelte
<script lang="ts">
  import { usePathContext } from "@daltonr/pathwrite-svelte";

  const ctx = usePathContext<ApplicationData>();
</script>

{#if ctx.snapshot}
  <input
    value={ctx.snapshot.data.firstName ?? ""}
    oninput={(e) => ctx.setData("firstName", e.currentTarget.value)}
  />
{/if}
```

`usePathContext()` throws a clear error if called outside a `<PathShell>`. It returns everything `usePath()` does except `destroy` — `snapshot` (typed `PathSnapshot | null` — narrow with `{#if ctx.snapshot}`), the navigation actions, `start`, `startSubPath` and `validate` — plus `services` and `showErrors`. `showErrors` says whether to show field errors now. It is true once the user has attempted Next on the step, after `validate()`, or while the shell's `validateWhen` prop is true. Gate inline errors on `ctx.showErrors` rather than on `snapshot.hasAttemptedNext`, so a step inside a nested shell shows its errors when the outer step is attempted.

> **Use `usePathContext()`, not raw `getContext()`.** The context key is a private `Symbol`, so calling Svelte's `getContext()` directly with a string key will silently return `undefined`. Always use `usePathContext()` from `@daltonr/pathwrite-svelte`.

---

## `<PathShell>` — default UI component

`<PathShell>` renders a progress indicator, step content area, validation messages, and navigation buttons. You supply per-step content as components in the `steps` record.

### Props

| Prop | Type | Default | Description |
|------|------|---------|-------------|
| `path` | `PathDefinition` | — | The path to run. Pass `path` for simple wizards where the shell manages the engine. |
| `engine` | `PathEngine` | — | An externally-managed engine (e.g. from `restoreOrStart()` for persistence). Mutually exclusive with `path`. May be provided after mount (e.g. once an async `restoreOrStart()` resolves): the shell adopts it, re-subscribing and re-seeding from the new engine. Set `autoStart` to `false` if the shell should not start its own path in the meantime. |
| `initialData` | `PathData` | `{}` | Initial data passed to `engine.start()` when the shell starts its path; not used when it restores one under `restoreKey`. |
| `restoreKey` | `string` | — | Keep this shell's state in the nearest outer `PathShell`'s data under this key, as `{ data, serializedState }` (`RestoreKeyValue`), updated on every change. On remount the shell restores from `serializedState`: same step, data and attempted state, and no `onEnter` / `onLeave` re-runs. An open sub-path is reopened too, if the path lists it in `subPaths`. The outer path reads inner values from `data[restoreKey].data`. Without usable stored state (none yet, a value written before 0.13, or a definition the state no longer fits), the shell starts afresh from `initialData`. No-op on a shell with no outer `PathShell`. |
| `autoStart` | `boolean` | `true` | Start the path automatically on mount. Ignored when `engine` is provided. |
| `backLabel` | `string` | `"Previous"` | Previous button label. |
| `nextLabel` | `string` | `"Next"` | Next button label. |
| `completeLabel` | `string` | `"Complete"` | Complete button label (last step). |
| `loadingLabel` | `string` | `undefined` | Label for the Next/Complete button while an async operation is in progress. When unset, the button keeps its label and shows a CSS spinner. |
| `cancelLabel` | `string` | `"Cancel"` | Cancel button label. |
| `confirm` | `(message: string, snapshot: PathSnapshot) => boolean \| Promise<boolean>` | — | Your own dialog for a path with a [`confirmCancel`](../../developer-guide/02-adapters.md#confirming-a-cancel) question, in place of the shell's Keep / Discard panel. Only `true` cancels. |
| `keepLabel` | `string` | `"Keep"` | Label for the button that keeps the path, in that panel. |
| `discardLabel` | `string` | `"Discard"` | Label for the button that cancels it, in that panel. |
| `hideCancel` | `boolean` | `false` | Hide the Cancel button. |
| `hideProgress` | `boolean` | `false` | Hide the progress indicator. Also hidden automatically for single-step top-level paths. |
| `hideFooter` | `boolean` | `false` | Hide the footer (navigation buttons). The error panel is still shown on async failure. |
| `validateWhen` | `boolean` | `false` | While `true` (including already at mount), the shell's summary and its steps show errors before the user attempts Next; step components read `usePathContext().showErrors`. Bind to the outer snapshot's `hasAttemptedNext` when this shell is nested inside a step of an outer shell. It does not change the engine. |
| `layout` | `"wizard" \| "form" \| "auto" \| "tabs"` | `"auto"` | `"wizard"`: Back on left, Cancel+Submit on right. `"form"`: Cancel on left, Submit on right, no Back. `"tabs"`: No progress header or footer — for tabbed interfaces. `"auto"` picks `"form"` for single-step paths. |
| `validationDisplay` | `"summary" \| "inline" \| "both"` | `"summary"` | Where `fieldErrors` are rendered. `"inline"` suppresses the shell's list so step components can render errors themselves. |
| `progressLayout` | `"merged" \| "split" \| "rootOnly" \| "activeOnly"` | `"merged"` | How the root and sub-path progress bars are arranged while a sub-path is active. |
| `services` | `unknown` | `null` | Services object made available to step components via `usePathContext<TData, TServices>().services`. |

The package README ([packages/svelte-adapter/README.md](../../../packages/svelte-adapter/README.md)) is the canonical reference for these props.

### Callbacks

| Callback | Type | Description |
|----------|------|-------------|
| `oncomplete` | `(data: PathData) => void` | Called when the path completes. |
| `oncancel` | `(data: PathData) => void` | Called when the path is cancelled. |
| `onevent` | `(event: PathEvent) => void` | Called for every engine event. |

### Step components

Step content is passed as the `steps` prop: a record of components keyed
`"pathId:stepId"`, where `pathId` is the `id` of the path the step belongs to.
Sub-path steps go in the same record under the sub-path's id, so a parent and a
sub-path can share a step id. For a StepChoice, `stepId` is the selected inner
step's id (`snapshot.formId`).

```svelte
<script lang="ts">
  import { PathShell } from "@daltonr/pathwrite-svelte";
  import DetailsStep from "./DetailsStep.svelte";
  import ReviewStep from "./ReviewStep.svelte";

  const myPath = { id: "signup", steps: [{ id: "details" }, { id: "review" }] };
</script>

<PathShell path={myPath} steps={{ "signup:details": DetailsStep, "signup:review": ReviewStep }} />
```

If no component is registered for the active step, `<PathShell>` renders
`No content for step "signup:details"` and warns in development.

Step content used to be passed as loose snippets named after each step ID.
That changed in 0.14.0, to match the React and Solid shells and so that a
mistyped prop is a type error rather than a silently missing step.

### Snippets

You can also replace the header, footer and completion panel with custom snippets. A custom `header` is shown even for single-step paths and hidden under `hideProgress` or `layout="tabs"`; `completion(snap)` replaces the default "All done." panel when `snap.status === "completed"` (`completionBehaviour: "stayOnFinal"`, the default):

```svelte
<PathShell path={myPath} steps={{ "signup:details": DetailsStep }}>
  {#snippet header(snap)}
    <p>Step {snap.stepIndex + 1} of {snap.stepCount} — {snap.stepTitle}</p>
  {/snippet}

  {#snippet footer(snap, actions)}
    <button onclick={actions.previous} disabled={snap.isFirstStep}>
      Back
    </button>
    <button onclick={actions.next} disabled={snap.pending !== null}>
      {snap.isLastStep && snap.nestingLevel === 0 ? "Submit" : "Continue"}
    </button>
  {/snippet}
</PathShell>
```

`actions` contains: `next`, `previous`, `cancel`, `goToStep`, `goToStepChecked`, `setData`, `restart`, `retry`, `suspend`.

---

## Other exports

| Export | Description |
|--------|-------------|
| `bindData(getSnapshot, setData, key)` | Two-way binding helper for inputs. Returns an object with a reactive `value` getter (reads `getSnapshot()?.data[key]`) and a `set(value)` method that calls `setData(key, value)`: `const name = bindData(() => path.snapshot, path.setData, "name")`, then `<input value={name.value} oninput={(e) => name.set(e.currentTarget.value)} />`. |
| `setPathContext(ctx)` | Sets the `PathContext` that `usePathContext()` reads, under the adapter's private `Symbol` key. Used internally by `<PathShell>`; call it only if you are building your own shell component. |
| `getPathContextOrNull()` | Reads the nearest ancestor `PathContext`, or `undefined` when there is none. Used internally by `<PathShell>` to reach the outer shell for `restoreKey`; it must be called before `setPathContext()` so it reads the parent rather than self. |

---

## Styling

`<PathShell>` ships with no embedded styles. Import the optional stylesheet:

```ts
import "@daltonr/pathwrite-svelte/styles.css";
```

All visual values are CSS custom properties:

```css
:root {
  --pw-color-primary: #8b5cf6;
  --pw-shell-radius: 12px;
}
```

---

## Complete example

A two-step job-application form. The first step collects personal details with `fieldErrors` validation. The second step (`"cover-note"`) uses `usePathContext()`.

```ts
// application-path.ts
import type { PathDefinition, PathData } from "@daltonr/pathwrite-svelte";

export interface ApplicationData extends PathData {
  firstName: string;
  email: string;
  coverNote: string;
}

export const applicationPath: PathDefinition<ApplicationData> = {
  id: "job-application",
  steps: [
    {
      id: "details",
      title: "Your Details",
      fieldErrors: ({ data }) => ({
        firstName: (data.firstName ?? "").trim().length < 2
          ? "First name must be at least 2 characters."
          : undefined,
        email: !(data.email ?? "").includes("@")
          ? "A valid email address is required."
          : undefined,
      }),
    },
    {
      id: "cover-note",
      title: "Cover Note",
      fieldErrors: ({ data }) => ({
        coverNote: (data.coverNote ?? "").trim().length < 20
          ? "Cover note must be at least 20 characters."
          : undefined,
      }),
    },
  ],
};
```

```svelte
<!-- DetailsStep.svelte — step component uses usePathContext -->
<script lang="ts">
  import { usePathContext } from "@daltonr/pathwrite-svelte";
  import type { ApplicationData } from "./application-path";

  const ctx = usePathContext<ApplicationData>();
</script>

{#if ctx.snapshot}
  <div>
    <label for="firstName">First name</label>
    <input
      id="firstName"
      value={ctx.snapshot.data.firstName ?? ""}
      oninput={(e) => ctx.setData("firstName", e.currentTarget.value)}
    />
    {#if ctx.snapshot.hasAttemptedNext && ctx.snapshot.fieldErrors.firstName}
      <p class="error">{ctx.snapshot.fieldErrors.firstName}</p>
    {/if}
  </div>
  <div>
    <label for="email">Email</label>
    <input
      id="email"
      type="email"
      value={ctx.snapshot.data.email ?? ""}
      oninput={(e) => ctx.setData("email", e.currentTarget.value)}
    />
    {#if ctx.snapshot.hasAttemptedNext && ctx.snapshot.fieldErrors.email}
      <p class="error">{ctx.snapshot.fieldErrors.email}</p>
    {/if}
  </div>
{/if}
```

```svelte
<!-- CoverNoteStep.svelte -->
<script lang="ts">
  import { usePathContext } from "@daltonr/pathwrite-svelte";
  import type { ApplicationData } from "./application-path";

  const ctx = usePathContext<ApplicationData>();
</script>

{#if ctx.snapshot}
  <label for="coverNote">Cover note</label>
  <textarea
    id="coverNote"
    rows="6"
    value={ctx.snapshot.data.coverNote ?? ""}
    oninput={(e) => ctx.setData("coverNote", e.currentTarget.value)}
    placeholder="Tell us why you're a great fit..."
  ></textarea>
  {#if ctx.snapshot.hasAttemptedNext && ctx.snapshot.fieldErrors.coverNote}
    <p class="error">{ctx.snapshot.fieldErrors.coverNote}</p>
  {/if}
{/if}
```

```svelte
<!-- JobApplicationFlow.svelte — host component -->
<script lang="ts">
  import { PathShell } from "@daltonr/pathwrite-svelte";
  import "@daltonr/pathwrite-svelte/styles.css";
  import { applicationPath } from "./application-path";
  import DetailsStep from "./DetailsStep.svelte";
  import CoverNoteStep from "./CoverNoteStep.svelte";

  function handleComplete(data) {
    console.log("Application submitted:", data);
  }
</script>

<PathShell
  path={applicationPath}
  initialData={{ firstName: "", email: "", coverNote: "" }}
  oncomplete={handleComplete}
  steps={{ "job-application:details": DetailsStep, "job-application:cover-note": CoverNoteStep }}
/>
```

**What this demonstrates:**

- `fieldErrors` on each step, which blocks Next with no explicit guard.
- `snapshot.hasAttemptedNext` gates inline error display.
- `usePathContext()` inside step components — provided automatically by `<PathShell>`.
- Step components keyed `"pathId:stepId"`: `"job-application:cover-note"`.

---

## Resetting the path

**Option 1 — Toggle mount** (simplest):

```svelte
<script>
  let isActive = $state(true);
</script>

{#if isActive}
  <PathShell
    path={myPath}
    steps={{ "signup:details": DetailsStep }}
    oncomplete={() => (isActive = false)}
  />
{:else}
  <button onclick={() => (isActive = true)}>Try Again</button>
{/if}
```

**Option 2 — `bind:this` + `restart()`** (in-place, no unmount):

```svelte
<script>
  let shellRef;
</script>

<PathShell
  bind:this={shellRef}
  path={myPath}
  steps={{ "signup:details": DetailsStep }}
  oncomplete={onDone}
/>

<button onclick={() => shellRef.restart()}>Start Over</button>
```

`restart()` resets to step 1 with the original `initialData` without unmounting the component.

© 2026 Devjoy Ltd. MIT License.
