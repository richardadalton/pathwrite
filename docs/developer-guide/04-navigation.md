# Chapter 4: Navigation and Guards

Navigation is the core of what Pathwrite does. Understanding how the engine moves between steps — and what happens at each boundary — makes the difference between debugging by guesswork and knowing exactly why your UI behaves as it does. This chapter walks through every navigation method, the precise sequence of events when a step transition occurs, and the guard system that controls whether transitions are allowed at all.

---

## The navigation methods

Pathwrite exposes four ways to move between steps. They differ in whether they check guards and whether they respect `shouldSkip`.

### `next()` and `previous()`

These are the workhorses. `next()` advances one step forward; `previous()` goes one step back. Both run the direction-appropriate guard on the current step, fire `onLeave` and `onEnter`, and skip any steps whose `shouldSkip` returns `true`.

```tsx
const { next, previous } = usePathContext();

<button onClick={() => next()}>Next</button>
<button onClick={() => previous()}>Back</button>
```

`previous()` is a no-op when already on the first step of a top-level path — the engine stays put and emits no event. When called on the first step of a sub-path, it cancels the sub-path and returns control to the parent.

### `goToStep(stepId, options?)`

Jumps directly to a named step. It calls `onLeave` on the current step and `onEnter` on the target, but it bypasses guards and `shouldSkip` entirely. Use this for non-linear flows — rejection paths, admin overrides, or any case where you know it is valid to land on a step regardless of what the guard would say.

```typescript
// Jump directly to a rejection step, bypassing all guards
await engine.goToStep("application-rejected");
```

Because guards are not checked, `goToStep` will happily take the user to a step they could not normally reach. Use it deliberately.

**`validateOnLeave` option**

Pass `{ validateOnLeave: true }` to mark the departing step as attempted before navigating. This causes `hasAttemptedNext` to be `true` if the user later returns to that step, so inline field errors become visible without ever clicking Next. This is the idiomatic pattern for tab mode:

```tsx
// Tab bar — switch tabs and reveal errors on the tab you just left
{snapshot.steps.map((step) => (
  <button key={step.id} onClick={() => goToStep(step.id, { validateOnLeave: true })}>{step.title}</button>
))}
```

**`hasAttemptedNext` is now per-step and persistent**

`hasAttemptedNext` tracks which steps have been attempted, not whether the engine is currently on an attempted step. The flag for a given step is set when `next()` is called on it (or when `goToStep` is called with `validateOnLeave: true`). It persists when the user navigates away and back. The entire set is only cleared by `start()` / `restart()`.

### `goToStepChecked(stepId)`

Jumps to a named step but first checks the direction-appropriate guard on the current step: `canMoveNext` when jumping forward, `canMovePrevious` when jumping backward. If the guard blocks, the jump does not happen. `shouldSkip` is not evaluated on the target.

```typescript
// Jump to review, but only if the current step's guard allows it
await engine.goToStepChecked("review");
```

This is the right choice for a stepper UI that lets users click ahead to any already-valid step — you want the guard to run, but you do not need `shouldSkip` to re-evaluate the intermediate steps.

### Reopening finished work

A form that was submitted may come back: a reviewer asks for a change, or the user wants to edit it. Every answer is there already, so don't make them press Next through all of it. Start the path with the saved data, then go to the step that needs attention:

```typescript
await engine.start(claimPath, savedClaim);
await engine.goToStep("damage"); // the step that the reviewer commented on
```

With `restoreOrStart()`, do it only when `restored` is `false`. A restored draft is already where the user left it.

The steps before it show as completed in `snapshot.steps`, so a step list can link to them. To let the user return to the end without going through the steps after it, offer a button that calls `goToStepChecked("review")`. It checks the step they are on, and no others.

That leaves one thing to check. A changed answer can make a later step incomplete, or bring in one that used to be skipped, and a jump goes past both. So have the last step check the whole form before it is sent:

```typescript
{
  id: "review",
  canMoveNext: ({ data }) => {
    const missing = incompleteSections(data); // your own function, from the same rules as the steps
    return missing.length === 0 || { allowed: false, reason: `Still to complete: ${missing.join(", ")}.` };
  },
}
```

---

## What happens at a step boundary

When `next()` is called, the engine follows a precise sequence. Understanding this sequence explains a great deal of behaviour that might otherwise seem like a quirk.

**1. `canMoveNext` is evaluated on the current step.**

If the guard returns `{ allowed: false, reason }`, the engine updates the snapshot with the reason surfaced as `blockingError`, marks this step as attempted (`hasAttemptedNext` becomes `true`), and stops. No hooks fire. The user stays on the current step.

If the guard is async, `snapshot.pending` reports `{ action: "next", phase: "validating" }` while it waits. Navigation controls should be disabled during this time. The full async flow is covered in Chapter 5.

**2. `onLeave` fires on the departing step.**

The hook can return a partial data patch. The engine holds the patch until the navigation commits in step 5. The user is still on the departing step at this point. Throwing from `onLeave` sets `status` to `"error"` and commits nothing.

**3. `shouldSkip` is evaluated on each candidate next step.**

The engine walks forward through the step array, calling `shouldSkip` on each step until it finds one that does not skip. If every remaining step skips, the path completes. Steps are evaluated in order — the engine never jumps over a step without asking whether it should.

**4. `onEnter` fires on the arriving step.**

Like `onLeave`, `onEnter` can return a data patch. It receives a `PathStepContext` with `isFirstEntry: true` on the first visit, which lets you distinguish initial setup from back-navigation re-entry.

**5. The navigation commits.**

Until now the snapshot has kept showing the departing step, with `snapshot.pending` describing the navigation's progress. Now the new step, the skipped steps and both hooks' patches become visible together, `pending` returns to `null`, and the engine emits a `stateChanged` event with `cause: "next"`. Any subscribed framework adapter (the `usePath()` hook, the Angular `PathFacade`, etc.) picks this up and re-renders. If any stage threw, none of this happens: the user stays where they were, with `status: "error"`.

This sequence applies in both directions for `previous()`, with `canMovePrevious` substituted for `canMoveNext` and the step array walked backward.

---

## Status and pending navigation

Two snapshot fields describe what the engine is doing. `snapshot.status` holds only settled states:

| Status | Meaning |
|---|---|
| `"idle"` | On a step, waiting for user input |
| `"completed"` | The path finished and stays on its final step (`completionBehaviour: "stayOnFinal"`) |
| `"error"` | A navigation failed and committed nothing — see `snapshot.error` |

`snapshot.pending` describes a navigation in flight, or is `null` when nothing is running. It names the action and the phase it is in:

| `pending.phase` | Running |
|---|---|
| `"validating"` | A `canMoveNext` or `canMovePrevious` guard |
| `"leaving"` | `onLeave`, or a parent step's `onSubPathCancel` |
| `"entering"` | `shouldSkip` and `onEnter` of the step being entered |
| `"completing"` | `onComplete`, or a parent step's `onSubPathComplete` |

For most navigation UI, the practical rule is: disable controls whenever `pending !== null`. The engine does not queue navigation calls — if a call arrives while a navigation is pending, it returns immediately without effect. Keeping buttons disabled prevents users from triggering this case. Do not also disable Next when the step is invalid; see [Keep Next pressable](#keep-next-pressable).

```tsx
<button onClick={() => next()} disabled={snapshot.pending !== null}>
  Next
</button>
<button
  onClick={() => previous()}
  disabled={snapshot.pending !== null || !snapshot.canMovePrevious}
>
  Back
</button>
```

A `"validating"` phase is the async guard state: the engine is waiting for a `canMoveNext` promise to resolve. Chapter 5 covers how to handle this in the UI.

---

## blockingError and validationDisplay

When `canMoveNext` returns `{ allowed: false, reason: "You must accept the terms." }`, the reason surfaces as `snapshot.blockingError`. This is distinct from `fieldErrors` (which are per-field) and from `snapshot.error` (which is a thrown exception). A blocking error means the guard ran and made an explicit decision to halt with a message.

The default `PathShell` renders `blockingError` automatically between the step content and the navigation buttons. If you are building a custom UI or want errors to appear inline, set `validationDisplay="inline"` on `PathShell` and render the error yourself:

```tsx
<PathShell
  path={myPath} // id: "signup"
  initialData={initialData}
  validationDisplay="inline"
  steps={{ "signup:details": <DetailsStep /> }}
/>
```

```tsx
// Inside DetailsStep
function DetailsStep() {
  const { snapshot } = usePathContext();
  return (
    <>
      {/* step fields ... */}
      {snapshot!.hasAttemptedNext && snapshot!.blockingError && (
        <p className="error-banner">{snapshot!.blockingError}</p>
      )}
    </>
  );
}
```

`blockingError` is cleared automatically when the user successfully navigates to a new step or calls `restart()`.

---

## canMoveNext and canMovePrevious

On a `PathStep`, `canMoveNext` and `canMovePrevious` are **guard functions**. Each receives a `PathStepContext` and returns a `GuardResult`: a plain boolean (`false` blocks with no message) or `{ allowed, reason }` when you want the reason surfaced as `blockingError`. They are the definition of the rule, and `next()` / `previous()` run them, awaiting an async one.

There is no `canMoveNext` on the snapshot: `next()` is the check. Calling it on a blocked step does not navigate; it marks the step attempted and, if a guard blocked, puts its reason in `blockingError`. (Before 0.17.0 the snapshot carried a `canMoveNext` boolean, evaluated synchronously on every snapshot. It invited disabling Next, which hides why the user cannot move on, and reported `true` for every async guard.)

```typescript
// PathStep definition — a guard function
{
  id: "details",
  canMoveNext: (ctx) => {
    if (!ctx.data.email?.includes("@")) {
      return { allowed: false, reason: "A valid email address is required." };
    }
    return true;
  }
}
```

```tsx
// After an attempt, the guard's reason
{snapshot.blockingError && <p role="alert">{snapshot.blockingError}</p>}
```

`fieldErrors` blocks Next by itself: if the step defines `fieldErrors` but not an explicit `canMoveNext`, `next()` does not advance while any field has an active error message. You only need an explicit `canMoveNext` guard when the rule is something other than "all fields valid."

The snapshot does carry `canMovePrevious`, which the shells disable Back on. It is evaluated synchronously on every snapshot: `true` unless an explicit `canMovePrevious` guard blocks it — including on the first step. Calling `previous()` on the first step of a top-level path is simply a no-op; the shells hide the Back button there using `snapshot.isFirstStep`, not `canMovePrevious`. (On the first step of a sub-path, `previous()` cancels the sub-path and returns to the parent.)

> **Angular:** The same snapshot properties are available on the `PathFacade` as signals: `facade.snapshot()?.blockingError`. The guard functions on `PathStep` are identical across all adapters.

### Keep Next pressable

Disable Next only while a navigation is pending, never because the step is invalid. That is what every shell does, and it is how errors reach the user:

- The shells show `fieldErrors` once the user has attempted the step (`snapshot.hasAttemptedNext`), and only pressing Next sets it. A Next disabled while the step is invalid can never be pressed, so the errors never appear: the user sees a greyed-out button and no reason.
- A guard's `reason` reaches the snapshot as `blockingError` only when `next()` runs, so a Next disabled on a guard has nothing to tell the user.
- A disabled button cannot be focused, and pressing it gives no feedback, which is worse for keyboard and screen-reader users.

Pressing Next on an invalid step does not navigate: it marks the step attempted, so the field errors appear, and if a guard blocked, `blockingError` holds its reason.

```tsx
<button onClick={() => next()} disabled={snapshot.pending !== null}>Next</button>
{snapshot.blockingError && <p role="alert">{snapshot.blockingError}</p>}
```

**If you want "disabled until valid".** It works only when the user can see why without pressing anything, so show the errors from the start and disable on `fieldErrors`, which are shown beside each field:

```tsx
// validateWhen shows every field error from the start.
<PathShell
  path={signup}
  steps={mySteps}
  validateWhen
  renderFooter={(snapshot, actions) => (
    <button
      onClick={actions.next}
      disabled={snapshot.pending !== null || Object.keys(snapshot.fieldErrors).length > 0}
    >
      Next
    </button>
  )}
/>
```

A step whose only rule is a guard should keep Next pressable even then: its reason is not available until the user tries.

---

## hasAttemptedNext

`snapshot.hasAttemptedNext` becomes `true` after the user calls `next()` for the first time on the current step — regardless of whether navigation succeeded. As described above, it is tracked per step id: it stays `true` for that step when the user leaves and comes back, and is cleared only by `start()` / `restart()` (a new sub-path launch starts with a clean set).

The purpose is progressive error disclosure: showing validation errors before the user has had a chance to fill in the form creates a confusing first impression. By gating error display on `hasAttemptedNext`, you let the user encounter the form clean, then surface errors only after they have tried to proceed.

```tsx
function EmailStep() {
  const { snapshot, setData } = usePathContext();
  const errors = snapshot!.fieldErrors;
  const attempted = snapshot!.hasAttemptedNext;

  return (
    <>
      <label htmlFor="email">Email address</label>
      <input
        id="email"
        value={String(snapshot!.data.email ?? "")}
        onChange={(e) => setData("email", e.target.value)}
      />
      {attempted && errors.email && (
        <span className="field-error">{errors.email}</span>
      )}
    </>
  );
}
```

The shell uses the same flag internally to decide when to render its automatic `fieldErrors` summary — you get consistent timing whether you use the shell's summary or your own inline errors.

---

## isDirty and resetStep

`snapshot.isDirty` is `true` when the current step's data differs from what it was when the step was entered. The engine takes a snapshot of `data` on each step entry and compares against it on every change. `isDirty` resets to `false` when the user navigates to a new step.

The most common use is a "Cancel changes" or "Reset" button that reverts in-progress edits without navigating away. Pair it with `resetStep()`, which restores data to the entry snapshot:

```tsx
function AddressStep() {
  const { snapshot, resetStep } = usePathContext();

  return (
    <>
      {/* address fields ... */}
      {snapshot!.isDirty && (
        <button
          type="button"
          onClick={() => resetStep()}
          className="secondary"
        >
          Cancel changes
        </button>
      )}
    </>
  );
}
```

`resetStep()` only reverts the current step's data — it does not navigate. The user stays on the same step with the data restored to what it was on entry. `isDirty` returns to `false` after the reset.

---

All the navigation so far has been synchronous. Chapter 5 covers async guards — the most powerful feature in the engine.

© 2026 Devjoy Ltd. MIT License.
