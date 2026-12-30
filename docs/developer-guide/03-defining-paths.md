# Chapter 3: Defining Paths

The `PathDefinition` is where you spend most of your time as a Pathwrite developer. It is the place where business logic lives: what steps exist, what data each step requires, when the user is allowed to advance, and what should happen when the flow ends. Getting comfortable with the full set of definition options gives you the vocabulary to express almost any flow without reaching for custom state management. This chapter covers every part of the definition in depth.

---

## PathDefinition structure

The top-level shape is straightforward. The fields you will use most, of which only `id` and `steps` are required:

```typescript
import type { PathDefinition } from "@daltonr/pathwrite-core";

type OnboardingData = {
  name: string;
  role: string;
  acceptedTerms: boolean;
};

const onboardingPath: PathDefinition<OnboardingData> = {
  id: "onboarding",            // required — unique within your app
  steps: [ /* ... */ ],        // required — ordered array of steps
  confirmCancel: "Discard your answers?",
  onComplete: async (data) => {
    await api.saveOnboarding(data);
  },
  onCancel: (data) => {
    analytics.track("onboarding_abandoned", { lastStep: "unknown" });
  },
};
```

The type parameter `<OnboardingData>` is the shape of the data object the engine will carry through all steps. Every hook and guard in every step receives a `Readonly<OnboardingData>` via `ctx.data`. TypeScript will check that your hook return values and `setData` calls match this shape.

**`id`** must be unique within your application. It appears in serialized state, analytics events, and sub-path callbacks, so choose something stable and descriptive.

**`onComplete`** fires when the user reaches the end of the last step and calls `next()`. It receives the final accumulated data object. This is where you would call an API, navigate the router, or dispatch to your application's state manager. It can be async; `snapshot.pending.phase` is `"completing"` while it runs.

**`onCancel`** fires when the path is cancelled via `engine.cancel()` (the shell's Cancel button calls this). It receives the data as it stood at the moment of cancellation. Pressing Back on the first step of a top-level path does *not* cancel it — `previous()` is a no-op there, and it stays put too when every earlier step is skipped. (Back on the first step of a *sub-path* does cancel the sub-path and return to the parent, but that fires the parent step's `onSubPathCancel`, not this callback.)

**`confirmCancel`** is the question a `PathShell` asks before its Cancel button cancels the path, such as `"Discard this application?"`. Without it, Cancel is immediate. Unlike the two callbacks, it works the same way on a sub-path. See [Confirming a cancel](02-adapters.md#confirming-a-cancel).

Both callbacks are called only for top-level paths. If this path is started as a sub-path inside another flow, completion and cancellation are handled by the parent step's `onSubPathComplete` and `onSubPathCancel` hooks instead.

---

## Steps

Each entry in `steps` is a `PathStep<TData>` object. Here is a full step with every property annotated:

```typescript
import type { PathStep } from "@daltonr/pathwrite-core";

const detailsStep: PathStep<OnboardingData> = {
  id: "details",        // required — unique within the path
  title: "Your details", // optional — shown in progress bars and breadcrumbs
  meta: { icon: "user" }, // optional — arbitrary data for your UI
  // ... hooks and guards described below
};
```

### `id` and `title`

`id` is the stable identifier used to link steps to their UI components, to navigate with `goToStep()`, and to track visited steps in persistence. It must be unique within the path: a path with two steps of the same id does not start. A sub-path is a path of its own, so it can reuse an id.

`title` is an optional human-readable label exposed on the snapshot as `snapshot.stepTitle` and in the `snapshot.steps` summary array. The default shell uses it in the progress indicator.

### `meta` — your own notes on a step

`meta` holds anything your UI wants to know about a step, such as an icon or a section name. The engine never reads it. You get it back as `snapshot.stepMeta`, and for every step in `snapshot.steps`.

Pathwrite cannot know what you will put there, so its type is `Record<string, unknown>`: any keys, holding anything. To have TypeScript check it, describe it with a type of your own and add `satisfies`:

```typescript
type StepNotes = { icon?: string; section?: string };

const detailsStep: PathStep<OnboardingData> = {
  id: "details",
  meta: { icon: "user", section: "About you" } satisfies StepNotes, // a typo such as `icno` is an error
};
```

To read it, say which type you expect:

```typescript
const notes: StepNotes = snapshot.stepMeta ?? {};
```

Two things to know:

- **Use a `type`, not an `interface`.** TypeScript refuses a variable declared with an `interface` where `meta` expects a `Record`, with the error "Index signature for type 'string' is missing". A `type` with the same fields is accepted.
- **Reading is a promise from you, not a check.** TypeScript does not compare `StepNotes` with what a step really holds. Keep its fields optional, because a step may have no `meta`, and a sub-path's steps may use theirs for something else.

### `fieldErrors` — per-field validation

`fieldErrors` is a synchronous function that receives `PathStepContext` and returns a map of field ID to error string (or `undefined` to indicate no error for that field):

```typescript
{
  id: "contact",
  fieldErrors: ({ data }) => ({
    email:   !data.email?.includes("@")    ? "Valid email address required."  : undefined,
    phone:   data.phone && !/^\d{10}$/.test(data.phone) ? "10 digits required." : undefined,
  }),
}
```

When the engine evaluates a snapshot, it calls `fieldErrors` with the current data and puts the result on `snapshot.fieldErrors`. Your step components can read individual messages from it to render inline errors.

The important consequence is that **`fieldErrors` blocks Next by itself**: when `fieldErrors` is defined and `canMoveNext` is not, `next()` treats the step as valid — and therefore moves forward — only when every value in the map is `undefined`. You get navigation blocking for free without writing a separate guard.

```typescript
// No canMoveNext needed — the engine derives it from fieldErrors automatically.
{
  id: "name",
  fieldErrors: ({ data }) => ({
    firstName: !data.firstName?.trim() ? "Required." : undefined,
    lastName:  !data.lastName?.trim()  ? "Required." : undefined,
  }),
}
```

#### The `"_"` key for form-level errors

Some validation failures do not belong to a single field. A password confirmation mismatch, for instance, could be attributed to either the `password` field or the `confirmPassword` field — or to neither. Use `"_"` as the field key for these cases:

```typescript
fieldErrors: ({ data }) => ({
  password:        !data.password        ? "Required." : undefined,
  confirmPassword: !data.confirmPassword ? "Required." : undefined,
  _: data.password && data.confirmPassword && data.password !== data.confirmPassword
    ? "Passwords do not match."
    : undefined,
})
```

The default shell renders `"_"` errors without a field label, in the same position as labelled field errors. When implementing custom UI, check for `snapshot.fieldErrors["_"]` separately.

#### `fieldErrors` must be synchronous

`fieldErrors` is called during snapshot construction, which is synchronous. If you provide an async function, it will be called but its result will be discarded — the snapshot will show `{}`, and Next will fail with an error, because the step was never checked. The same happens if `fieldErrors` throws, for example because it reads data that has not loaded. If validation depends on asynchronous state (for example, checking email availability), resolve that state separately, store the result in `data` with `setData`, and reference it from a synchronous `fieldErrors`. Async guards are covered in Chapter 5.

### `fieldWarnings` — non-blocking hints

`fieldWarnings` has exactly the same shape as `fieldErrors` but is purely informational. Warnings never affect `canMoveNext`, they are never gated behind `hasAttemptedNext`, and the shell renders them in amber rather than red. Use them for character counters, format suggestions, and advisory messages that should not prevent the user from proceeding:

```typescript
{
  id: "bio",
  fieldErrors: ({ data }) => ({
    bio: !data.bio?.trim() ? "Bio is required." : undefined,
  }),
  fieldWarnings: ({ data }) => ({
    bio: (data.bio?.length ?? 0) > 280
      ? `${data.bio!.length - 280} characters over the recommended limit.`
      : undefined,
  }),
}
```

Because warnings are always visible — not gated by any attempt flag — they work well as live feedback that updates as the user types. Errors, by contrast, are typically shown only after the first navigation attempt (see *hasAttemptedNext and progressive disclosure* below).

### `canMoveNext` — explicit navigation guards

Most of the time, `fieldErrors` handles forward-navigation blocking, and you do not need `canMoveNext` at all. Reach for it when the condition for allowing navigation is something other than "all fields are valid":

```typescript
{
  id: "terms",
  fieldErrors: ({ data }) => ({
    _: !data.acceptedTerms ? "You must accept the terms." : undefined,
  }),
  // Explicit override — only allow Next when the checkbox is checked.
  // fieldErrors alone would work here too; this shows the pattern.
  canMoveNext: ({ data }) => data.acceptedTerms === true,
}
```

`canMoveNext` can also return a structured object to provide a blocking reason:

```typescript
canMoveNext: ({ data }) => {
  if (!data.acceptedTerms) {
    return { allowed: false, reason: "You must accept the terms before continuing." };
  }
  return true;
}
```

The `reason` string is surfaced on `snapshot.blockingError`, which the default shell renders automatically. In custom UI, display it conditionally:

```tsx
{snapshot.hasAttemptedNext && snapshot.blockingError && (
  <p className="error">{snapshot.blockingError}</p>
)}
```

`canMoveNext` can be async — the engine awaits it, and `snapshot.pending.phase` is `"validating"` while it runs. Async guards and their UX implications are covered in Chapter 5.

### `shouldSkip` — dynamic step exclusion

`shouldSkip` returns `true` when a step should be omitted from the flow based on the current data. The engine evaluates it during navigation — when moving forward or backward — and automatically steps past any skipped steps without stopping:

```typescript
steps: [
  { id: "account-type" },
  {
    id: "vat-details",
    shouldSkip: ({ data }) => data.accountType !== "business",
  },
  { id: "review" },
]
```

A few things to keep in mind. Skipped steps are not counted in `snapshot.stepCount` and do not appear in `snapshot.steps`, so the progress bar reflects only visible steps.

The engine learns that a step is skipped when navigation reaches it, not when the answers change. Until the user has gone past it, a step that will be skipped is still listed; and one that was skipped, and is needed after a change of answer, is missing until they pass it again. If your step list has to follow the answers at once, keep the condition in a function of its own, use it in `shouldSkip`, and filter `snapshot.steps` with it too.

If all remaining steps would be skipped going forward, the engine completes the path. If all preceding steps would be skipped going backward, the user stays on the current step, which becomes the first one, so the shells stop showing Back (a sub-path pops back to its parent instead). The step's `onLeave` has already run by then, because what it returns can decide what is skipped.

Like `canMoveNext`, `shouldSkip` can be async — covered in Chapter 5.

### `onEnter` and `onLeave` — lifecycle hooks

These hooks fire as the user moves through the path. They are for side effects and data initialisation, not for validation or blocking — use `canMoveNext` for that.

**`onEnter`** fires when the engine arrives at a step, including when the user navigates backward. It can return a partial data patch that the engine will merge into the accumulated data:

```typescript
{
  id: "shipping",
  onEnter: async ({ data, isFirstEntry }) => {
    if (!isFirstEntry) return; // Don't overwrite data on Back/re-entry
    const address = await api.getDefaultAddress(data.userId);
    return { shippingAddress: address };
  },
}
```

`ctx.isFirstEntry` is `true` only on the very first visit to the step within the current path instance. On all subsequent entries — for example, when the user goes Back and returns — it is `false`. Always guard one-time initialisation logic with `isFirstEntry` to avoid overwriting data the user has already filled in.

**`onLeave`** fires when the engine departs a step — but only when navigation is actually allowed. If a guard blocks navigation, `onLeave` does not run. Like `onEnter`, it can return a partial data patch:

```typescript
{
  id: "billing",
  onLeave: ({ data }) => {
    // Normalise the card number format before leaving the step
    return { cardNumber: data.cardNumber?.replace(/\s/g, "") };
  },
}
```

Both hooks can be async. While they run, `snapshot.pending.phase` is `"entering"` or `"leaving"`, and the snapshot keeps showing the step the user is leaving. Their patches are applied together when the navigation commits, so a step never appears without the data its `onEnter` loads. If either hook throws, neither patch is applied and the user stays where they were. A retry runs both hooks again, so a hook with side effects (an API write, say) must be safe to repeat.

---

### The same form on more than one step

A step and its form are separate things. Each step needs its own `id`, but two steps can show the same component. A home and a billing address are two steps, because they hold different answers, and one form:

```tsx
steps={{
  "checkout:home-address":    <AddressForm field="home" />,
  "checkout:payment":         <PaymentForm />,
  "checkout:billing-address": <AddressForm field="billing" />,
}}
```

The form takes the name of the field it fills in, so that the second address does not overwrite the first. If the form is needed any number of times, such as once for each vehicle in a claim, use a [sub-path](./06-sub-paths.md) instead.

---

## Mistakes in a definition

`start()` and `startSubPath()` look over a definition before they run it, with every sub-path it lists in `subPaths`, and throw if it has one of these mistakes:

- a path with no steps, or a path or step with no `id`
- two steps with the same `id`
- a `StepChoice` with no steps to choose from, or with two of the same `id`
- two different sub-paths with the same `id`

A name that Pathwrite does not use, such as `canMoveNxt`, is a warning in the console, because that rule would never run. TypeScript catches most of those before you start the path.

If you have a workflow and no app yet, put `checkPath()` in a test. It returns a list of the same mistakes:

```ts
import { checkPath } from "@daltonr/pathwrite-core";

it("is put together correctly", () => {
  expect(checkPath(onboardingPath)).toEqual([]);
});
```

It cannot tell you whether the workflow is *right*. It calls none of your functions, so it does not know which form a `StepChoice` will select, whether a step can be reached, or whether a rule says what you meant. [Test those](./11-testing.md) by running the path.

---

## StepChoice — variant forms

Sometimes the same logical position in a flow needs different UI depending on earlier choices. A shipping address step might show a US form (state dropdown, ZIP code) or a EU form (region field, postal code). The data structure is different; the components are different; but from the user's perspective it is one step.

`StepChoice` handles this case. Instead of a `PathStep`, you put a `StepChoice` in the `steps` array. The choice has its own `id` (used for progress tracking and `goToStep`), a `select` function that returns which inner step to activate, and a `steps` array of the candidate `PathStep` objects:

```typescript
import type { StepChoice } from "@daltonr/pathwrite-core";

const addressChoice: StepChoice<CheckoutData> = {
  id: "address",
  title: "Shipping address",
  select: ({ data }) => data.country === "US" ? "address-us" : "address-eu",
  steps: [
    {
      id: "address-us",
      fieldErrors: ({ data }) => ({
        state:   !data.state   ? "State is required."   : undefined,
        zipCode: !data.zipCode ? "ZIP code is required." : undefined,
      }),
    },
    {
      id: "address-eu",
      fieldErrors: ({ data }) => ({
        region:     !data.region     ? "Region is required."      : undefined,
        postalCode: !data.postalCode ? "Postal code is required."  : undefined,
      }),
    },
  ],
};
```

The progress bar shows one step. The engine calls `select` on entry to determine which inner step is active, runs that step's hooks and guards as normal, and exposes the inner step's `id` on `snapshot.formId`.

`PathShell` keys a choice's template by the selected inner step's id, not the choice's — a template under `"checkout:address"` is never used:

```tsx
steps={{
  "checkout:address-us": <USAddressForm />,
  "checkout:address-eu": <EUAddressForm />,
}}
```

To share one template across variants, register it under each inner id and branch on `snapshot.formId` inside it:

```tsx
function AddressStep() {
  const { snapshot } = usePathContext<CheckoutData>();

  return snapshot!.formId === "address-us"
    ? <USAddressForm />
    : <EUAddressForm />;
}
```

`StepChoice` also supports `shouldSkip` at the choice level, with the same semantics as on a `PathStep`.

---

## Path-level hooks

`onComplete` and `onCancel` on the `PathDefinition` are the path-level lifecycle hooks. They are distinct from any UI-level `onComplete` prop you might pass to `PathShell` — the definition's `onComplete` fires as part of the engine's lifecycle and is where business logic belongs (API calls, state updates, audit logs). The shell's `onComplete` prop is a UI notification for triggering transitions or navigation.

```typescript
const checkoutPath: PathDefinition<CheckoutData> = {
  id: "checkout",
  steps: [ /* ... */ ],
  onComplete: async (data) => {
    // Business logic here — this is part of the definition, not the UI.
    const order = await api.createOrder(data);
    analytics.track("checkout_completed", { orderId: order.id });
  },
  onCancel: (data) => {
    analytics.track("checkout_abandoned", { itemCount: data.items.length });
  },
};
```

### When the submission does not succeed

Two different things can go wrong, and the user needs different help with each:

```typescript
onComplete: async (data) => {
  const response = await api.submitClaim(data); // throws if it cannot be reached

  // The server's answer is no: say why, so the user can correct it.
  if (response.rejected) return { allowed: false, reason: response.message };
},
```

- **It was refused:** return `{ allowed: false, reason }`, as from [`canMoveNext`](05-async.md#guard-result-shapes). The user stays on the final step with the reason in `snapshot.blockingError`, and the shell keeps its usual buttons, so they can go back and correct what was wrong. The path has not completed, and a saved draft is kept.
- **It did not get through:** throw. The shell shows an error panel with "Try again".

Watch for APIs that do not throw when they refuse: `fetch` resolves normally for a 422 or a 500. The error's message, like the reason, is shown to the user, so write it for them: "Policy 1234 has expired", not "HTTP 422".

If `onComplete` throws, the engine sets `snapshot.status` to `"error"` and populates `snapshot.error`, and the user stays on the final step. The shell renders an error state with a retry option. A retry re-issues the whole `next()`: the last step's `canMoveNext` and `onLeave` run again, then `onComplete`. So make `onComplete` safe to repeat, for example by sending an idempotency key with the submission.

---

## `completionBehaviour` — post-completion engine state

By default, when a path completes the engine stays on the final step with `snapshot.status === "completed"`. This lets `PathShell` render a completion panel inside the same component tree as the rest of the path — no external state management or conditional rendering required. The three available values are:

| Value | What happens |
|---|---|
| `"stayOnFinal"` | **(default)** Engine stays on the last step. `snapshot.status` becomes `"completed"`. All steps are marked completed, `canMoveNext` and `canMovePrevious` are `false`, `progress` is `1.0`. `PathShell` renders a `completionContent` panel (default: "All done." + "Start over"). |
| `"dismiss"` | Engine clears its state. `snapshot()` returns `null`. The old default — useful when you need to fully unmount the shell on completion. |
| `"reset"` | Engine immediately restarts from step 1 with the original `initialData`. Useful for kiosk flows, surveys, or any path designed to loop. |

```typescript
const surveyPath: PathDefinition<SurveyData> = {
  id: "survey",
  completionBehaviour: "reset",   // run again automatically after each submission
  steps: [ /* ... */ ],
  onComplete: async (data) => {
    await submitSurveyResponse(data);
  },
};
```

`onComplete` always fires before the behaviour takes effect, so the callback receives the final data regardless of which option is chosen. The engine only transitions after `onComplete` resolves without refusing (or immediately, if `onComplete` is synchronous or not defined).

---

## `hasAttemptedNext` and progressive disclosure

`fieldErrors` is evaluated on every snapshot — including the very first one, before the user has typed anything. If you render error messages unconditionally, the user sees a wall of errors before they have had a chance to fill in the form. That is not good UX.

The engine tracks this with `snapshot.hasAttemptedNext`. It is `false` for a step the user has never tried to leave and flips to `true` the first time `next()` is called on that step (or `goToStep`/`goToStepChecked` with `{ validateOnLeave: true }`), regardless of whether navigation succeeded. The flag is tracked per step id and persists: if the user attempts step A, goes back to step B, then returns to A, `hasAttemptedNext` is still `true` on A. It is scoped to the path instance — a freshly launched sub-path starts clean — and the whole set is cleared only by `start()` / `restart()`.

Use it to gate error display:

```tsx
function EmailStep() {
  const { snapshot, setData } = usePathContext<SignupData>();
  const errors = snapshot!.fieldErrors;
  const attempted = snapshot!.hasAttemptedNext;

  return (
    <div>
      <label htmlFor="email">Email address</label>
      <input
        id="email"
        type="email"
        value={snapshot!.data.email ?? ""}
        onChange={(e) => setData("email", e.target.value)}
      />
      {attempted && errors.email && (
        <span className="error">{errors.email}</span>
      )}
    </div>
  );
}
```

This pattern — hide errors until first attempt, show them immediately on all subsequent renders — is the standard Pathwrite approach to progressive disclosure. The default shell applies it automatically to its own error summary rendering. When you render errors inline yourself, you own the gating, and `hasAttemptedNext` gives you the flag to do it correctly.

Note that `fieldWarnings` are never gated by `hasAttemptedNext`. Because warnings are non-blocking advisories, it is appropriate to show them as the user types without waiting for a navigation attempt.

---

You now know how to describe a path. Chapter 4 covers what happens when a user moves through it.

© 2026 Devjoy Ltd. MIT License.
