# Chapter 5: Async Patterns

Async guards change the developer's mental model in a meaningful way. A synchronous guard gives you an immediate answer — the step either passes or it does not. An async guard introduces a third state: pending. During that pending window, the engine is actively working, the snapshot communicates that fact through `snapshot.pending`, and the UI needs to reflect it. Getting this right means your users see a responsive, honest interface; getting it wrong means confusing flickers, double submissions, or silent failures. This chapter covers every dimension of async in Pathwrite.

---

## Async canMoveNext

Any `canMoveNext` guard can return a `Promise<GuardResult>`. The engine `await`s it, and during that time the snapshot reports `pending: { action: "next", phase: "validating" }`. The common case is an API call that must complete before the user is allowed to advance.

Here is a complete example: an eligibility step that checks whether the applicant qualifies before proceeding.

```typescript
const applicationPath: PathDefinition<ApplicationData> = {
  id: "application",
  steps: [
    { id: "personal-details" },
    {
      id: "eligibility-check",
      canMoveNext: async (ctx) => {
        const result = await eligibilityApi.check({
          age:      ctx.data.age,
          region:   ctx.data.region,
          category: ctx.data.category,
        });
        if (!result.eligible) {
          return { allowed: false, reason: result.reason };
        }
        return true;
      }
    },
    { id: "offer-details" },
    { id: "confirmation" },
  ]
};
```

When the user clicks Next on the eligibility step:

1. The engine sets `snapshot.pending` to `{ action: "next", phase: "validating" }` and emits a snapshot. `status` stays `"idle"`, and the snapshot still shows the eligibility step.
2. `canMoveNext` runs asynchronously.
3. If it resolves `true`, the engine continues with `onLeave` (`phase: "leaving"`) and the next step's `onEnter` (`phase: "entering"`). The user keeps seeing the eligibility step throughout. When `onEnter` finishes, the navigation commits: the new step, both hooks' patches and `pending: null` arrive in a single snapshot.
4. If it resolves `{ allowed: false, reason }`, the engine sets `blockingError` to the reason, clears `pending`, and stays on the current step.
5. If it throws, nothing commits: the user stays on the eligibility step and `status` becomes `"error"` (covered below).

The `loading` label on `PathShell` controls what the Next button shows while a navigation is pending:

```tsx
<PathShell
  path={applicationPath}
  initialData={initialData}
  onComplete={handleComplete}
  labels={{ loading: "Checking eligibility…" }}
  steps={{
    "application:personal-details":  <PersonalDetailsStep />,
    "application:eligibility-check": <EligibilityStep />,
    "application:offer-details":     <OfferStep />,
    "application:confirmation":      <ConfirmationStep />,
  }}
/>
```

In a custom (headless) UI, show a loading state by checking `pending` directly:

```tsx
<button onClick={() => next()} disabled={snapshot.pending !== null}>
  {snapshot.pending?.phase === "validating" ? "Checking…" : "Next"}
</button>
```

`next()` runs an async `canMoveNext` and waits for it; nothing else does. While it runs, `pending.phase` is `"validating"`, which is what the label above shows. See also [Keep Next pressable](04-navigation.md#keep-next-pressable).

---

## Async shouldSkip

`shouldSkip` can also be async. When the engine evaluates whether to skip a candidate step during navigation, it `await`s any promise that `shouldSkip` returns before proceeding.

```typescript
{
  id: "enhanced-verification",
  shouldSkip: async (ctx) => {
    // Only show this step if the user's account tier requires it
    const tier = await accountApi.getTier(ctx.data.userId);
    return tier !== "premium";
  }
}
```

While an async `shouldSkip` is resolving, the navigation is still pending (`phase: "entering"`), and the snapshot keeps showing the step the user is leaving. Skips are confirmed only when the navigation commits. Until a step has been evaluated, the progress bar counts it optimistically, so the bar can appear to "jump" slightly at the commit when a skip is confirmed. This is expected and honest: the engine does not know the final step count until it has evaluated every skip.

Note that Pathwrite emits a `console.warn` when an async `shouldSkip` is encountered, because async skip evaluation can introduce perceptible latency during navigation. Where possible, preload the data and use a synchronous `shouldSkip` that reads from `ctx.data`.

---

## Pending navigation in depth

A navigation in flight is not a status. It is described by `snapshot.pending`, which is `null` when the engine is settled and otherwise names the action and the phase it is in:

```typescript
snapshot.pending: {
  action: PendingAction; // "start" | "startSubPath" | "next" | "previous" | "goToStep" | "goToStepChecked" | "cancel"
  phase:  PendingPhase;  // "validating" | "leaving" | "entering" | "completing"
} | null
```

| Phase | Running |
|---|---|
| `"validating"` | `canMoveNext` / `canMovePrevious` |
| `"leaving"` | `onLeave`, or a parent step's `onSubPathCancel` |
| `"entering"` | `shouldSkip` and `onEnter` of the step being entered |
| `"completing"` | `onComplete`, or a parent step's `onSubPathComplete` |

Every phase change emits a `stateChanged` event, so a UI can show "Checking…" during `validating` and "Saving…" during `leaving`.

Everything else on the snapshot describes the **last committed state**. While `next()` is pending, `stepId`, `data` and the progress bar still describe the step the user is on. The navigation commits all at once: the new position, every hook's patch and `pending: null` arrive in one snapshot. A snapshot pulled with `engine.snapshot()` mid-flight always matches the last one emitted.

This means a step with a slow `onEnter` does not appear until its data has loaded; the step being left stays on screen, with the navigation pending. If you would rather show the new step straight away with a skeleton, let the step component load its own data after it mounts instead of doing it in `onEnter`.

The engine does not queue concurrent navigation calls. If `next()` is called while `pending !== null`, the call returns immediately without effect. Disable navigation controls for the entire duration:

```tsx
const busy = snapshot.pending !== null;

<button onClick={() => previous()} disabled={busy || !snapshot.canMovePrevious}>
  Back
</button>
<button onClick={() => next()} disabled={busy}>
  {snapshot.pending?.phase === "validating" ? "Checking…" : "Next"}
</button>
```

Inputs do not need to be disabled. `setData()` is allowed while a navigation is pending: it updates committed data straight away. When the navigation commits, a key that one of its hooks patched wins over a value typed in the meantime.

The final step is the exception. `onComplete` gets the data as it was when the last `next()` began, so an edit made while the path is completing is not submitted, and the completed path does not show it. If your last step has a slow guard or `onComplete`, disable its inputs while `pending !== null`. [Overlapping calls](../reference/core-api.md#overlapping-calls) lists what every call does while a navigation is in flight.

The `PathShell` handles all of this automatically. It disables its buttons while `pending !== null`, and when a `loading` label is provided it shows that label on the Next button for the same duration.

To wait for the engine to settle (in tests, on the server, or before reading state for persistence), use `await engine.settled()`. It resolves with the snapshot once `pending` is `null`, and resolves immediately if nothing is in flight.

---

## Error handling: the error status

If an async guard (or a `shouldSkip`, or any async hook — `onEnter`, `onLeave`, `onComplete`, `onSubPathComplete`, `onSubPathCancel`) throws an unhandled exception, the navigation fails and the engine moves to `"error"` status. `snapshot.error` describes what happened:

```typescript
snapshot.error: {
  message:    string;        // the error's message
  action:     PendingAction; // the navigation that failed, e.g. "next"
  phase:      PendingPhase;  // "validating" | "entering" | "leaving" | "completing"
  retryCount: number;        // how many times retry() has been called
} | null
```

The `phase` tells you which operation failed. `errorPhaseMessage(phase)` from `@daltonr/pathwrite-core` converts it to a human-readable string for display.

**A failed navigation commits nothing.** The user stays on the step they were on, and no hook's patch is applied. If the next step's `onEnter` throws, the user is still on the step they were leaving, and that step's `onLeave` patch has not been applied either. The one exception is the first step of a root `start()` or `restart()`. There is no earlier step to stay on, so that step is committed straight away, and if its `onEnter` throws, the user sees it with the error. If a `shouldSkip` throws before the first step is found, the user sees the step it belongs to, with the error, and a retry looks for the first step again.

Two methods handle recovery:

- **`retry()`** re-issues the navigation that failed (`error.action`) from the start, guard and `onLeave` included. It increments `retryCount` on each call, which lets you change your advice after repeated failures.
- **`suspend()`** clears the error without retrying. It emits `stateChanged` with the cleared snapshot, so the shell drops its error panel, then a `"suspended"` event, which your application can use to dismiss the wizard UI. Use it for a "Leave" button of your own, for example when the wizard is in a dialog. It does not save anything: a [`persistence()`](09-persistence.md) observer does that as the user goes.

Here is a retry UI pattern you can drop into any headless step:

```tsx
function ErrorPanel() {
  const { snapshot, retry } = usePathContext();
  const err = snapshot!.error;

  if (!err) return null;

  const phaseMessage = errorPhaseMessage(err.phase); // from @daltonr/pathwrite-core
  const escalated = err.retryCount >= 2;

  return (
    <div className="error-panel" role="alert">
      <p className="error-title">{phaseMessage}</p>
      <p className="error-detail">{err.message}</p>
      <div className="error-actions">
        <button onClick={() => retry()}>
          {escalated ? "Try once more" : "Try again"}
        </button>
      </div>
    </div>
  );
}
```

The `PathShell` renders its own error panel when `status === "error"`, with a "Try again" button. If you are using the shell, no extra code is needed.

### Telling the user whether their work is safe

After a failure, the user may want to close the page. Whether they can depends on whether a draft was saved, and only your app knows that. `snapshot.hasPersistence` says that saving is set up, not that it is working, and the same lost connection often stops both. Keep track with the two callbacks of `persistence()`, and show your own message beside the shell:

```typescript
persistence({
  store,
  key,
  onSaveSuccess: () => setDraftSafe(true),
  onSaveError: () => setDraftSafe(false), // "Your changes are not saved. Keep this page open."
});
```

### Hooks may re-run on retry

Because `retry()` re-issues the whole navigation, guards and hooks that already succeeded run again. For example, if `onLeave` POSTs the step's data and the next step's `onEnter` then fails, a retry runs that `onLeave` and its POST a second time. Make side-effecting hooks idempotent: use an upsert or an idempotency key rather than a plain create, or record the result in data and skip the call when it is already there. A hook that only returns a patch needs no changes, because its patch is applied only when the navigation commits.

> **Angular:** `PathFacade` exposes `snapshot()?.error` as a signal. The retry and suspend methods are on the facade directly: `facade.retry()`, `facade.suspend()`.

---

## Guard result shapes

Both sync and async `canMoveNext` (and `canMovePrevious`) accept any of these return values:

```typescript
// Allow navigation — both forms are equivalent
return true;
return { allowed: true };   // this form is not in the type definition but true covers it

// Block silently — no message shown
return false;               // not a valid GuardResult; use the object form for blocking
return { allowed: false };

// Block with a message — surfaces as snapshot.blockingError
return { allowed: false, reason: "You must complete all required fields before continuing." };
```

Practically, `true` is the idiomatic allow and `{ allowed: false, reason }` is the idiomatic block. The `reason` string is shown directly to users, so write it in plain language.

A complete example showing all meaningful shapes:

```typescript
{
  id: "payment-details",
  canMoveNext: async (ctx) => {
    // Missing data — block silently (fieldErrors already covers the message)
    if (!ctx.data.cardToken) {
      return { allowed: false };
    }

    // Validate with the payments API
    let result;
    try {
      result = await paymentsApi.validateCard(ctx.data.cardToken);
    } catch {
      throw new Error("Could not reach the payments service. Please try again.");
    }

    if (!result.valid) {
      return { allowed: false, reason: result.declineMessage ?? "Card validation failed." };
    }

    return true;
  }
}
```

Note the explicit `throw` for network failures. Returning `{ allowed: false }` leaves the engine `"idle"` on the current step — it is a guard decision, not a crash. Throwing moves the engine to `"error"` status and lets the user try again. Use the right one for the situation.

---

## Timing and debouncing

Async guards run fresh on every `next()` call. If the guard makes a network request and the user clicks Next, waits for the check to fail, edits nothing, and clicks Next again — the API call fires twice. For expensive checks, this is worth considering.

The simplest caching strategy is to store the result in `data` after the first successful check and return early on subsequent calls:

```typescript
{
  id: "email-verification",
  canMoveNext: async (ctx) => {
    // Already verified in this session — skip the round-trip
    if (ctx.data.emailVerified === true) return true;

    const available = await userApi.checkEmailAvailability(ctx.data.email);
    if (!available) {
      return { allowed: false, reason: "That email address is already registered." };
    }

    // Patch the result into data so we don't re-check on retry
    // (returning a patch from canMoveNext is not supported —
    //  use setData from outside, or store in a service)
    return true;
  }
}
```

Because `canMoveNext` cannot return a data patch (only `onEnter` and `onLeave` can), the caching pattern is typically handled by a service layer that the guard calls. The service caches the result keyed by the input value and returns it on subsequent calls without a network round-trip. This pattern is developed fully in Chapter 8.

---

Async patterns work the same way inside sub-paths, which are the engine's mechanism for branching and nested flows — covered next.

© 2026 Devjoy Ltd. MIT License.
