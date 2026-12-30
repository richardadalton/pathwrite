# Getting Started — Angular

Pathwrite's Angular adapter provides `PathFacade`, an `@Injectable` service that exposes path state and events as RxJS observables and Angular signals. The recommended API for step components is `usePathContext()`, which mirrors React's and Vue's `usePathContext()` for a consistent cross-framework experience.

## Installation

```bash
npm install @daltonr/pathwrite-core @daltonr/pathwrite-angular
```

Peer dependencies: `@angular/core`, `@angular/common`, `@angular/forms >= 17.0.0 < 23`, `rxjs >= 7.0.0`.

The types you need to write components are re-exported from the Angular package. Import the rest, such as `PathObserver` and `PathStore`, from `@daltonr/pathwrite-core`:

```ts
import {
  PathFacade,
  usePathContext,
  syncFormGroup,
  PathEngine,
  PathDefinition,
  PathData,
  PathSnapshot,
  PathEvent,
} from "@daltonr/pathwrite-angular";
```

The shell component is in a separate entry point so headless-only usage does not pull in the Angular compiler:

```ts
import {
  PathShellComponent,
  PathStepDirective,
  PathShellHeaderDirective,
  PathShellFooterDirective,
  PathShellCompletionDirective,
} from "@daltonr/pathwrite-angular/shell";
```

---

## `PathFacade` — injectable service

`PathFacade` is the core service. It owns the engine instance, bridges it to RxJS and signals, and handles cleanup via `ngOnDestroy`.

### Gotcha — always provide `PathFacade` at the component level

`PathFacade` **must be provided at the component level** (or a parent component), not in the root injector. This gives each wizard its own isolated engine instance and ensures Angular destroys it automatically when the providing component is destroyed.

```typescript
@Component({
  providers: [PathFacade],   // ← Required here, not in app root
})
export class MyWizardComponent {
  protected readonly facade = inject(PathFacade);
}
```

Providing `PathFacade` in `providers: [PathFacade]` at the root `AppModule` or a lazy-loaded module would share one engine instance across the entire application, which is almost never correct.

### Observables and signals

| Member | Type | Description |
|--------|------|-------------|
| `state$` | `Observable<PathSnapshot \| null>` | Current snapshot. `null` when no path is active. Backed by a `BehaviorSubject` — late subscribers receive the current value immediately. |
| `stateSignal` | `Signal<PathSnapshot \| null>` | Pre-wired signal version of `state$`. No `toSignal()` call needed. Use directly in signal-based components. |
| `events$` | `Observable<PathEvent>` | All engine events: `stateChanged`, `completed`, `cancelled`, `resumed`. |

### Methods

| Method | Description |
|--------|-------------|
| `start(definition, data?)` | Start or re-start a path. |
| `restart()` | Tear down any active path (without firing hooks) and restart the root path with the `initialData` from the original `start()`. Takes no arguments; throws if nothing has been started. |
| `startSubPath(definition, data?, meta?)` | Push a sub-path. Requires an active path. `meta` is returned unchanged to `onSubPathComplete` / `onSubPathCancel` on the parent step. |
| `next()` | Advance one step. Completes the path on the last step. |
| `previous()` | Go back one step. No-op on the first step of a top-level path. |
| `cancel()` | Cancel the active path (or sub-path). |
| `setData(key, value)` | Update a single data value. When `TData` is specified, `key` and `value` are type-checked against your data shape. |
| `goToStep(stepId)` | Jump directly to a step by ID. Calls `onLeave`/`onEnter`; bypasses guards and `shouldSkip`. |
| `goToStepChecked(stepId)` | Jump to a step by ID, checking the current step's guard first. |
| `resetStep()` | Restore the current step's data to what it was when the step was entered. Emits `stateChanged` with cause `"resetStep"`; no hooks run. |
| `retry()` | Re-issue the navigation that set `snapshot().error`, from the start: its guard and hooks run again. Increments `retryCount` on repeated failure. No-op when there is no pending error. |
| `suspend()` | Pause the path with intent to return. Emits `suspended`; all state and data are preserved. |
| `validate()` | Trigger inline validation on all steps without navigating. Sets `snapshot().hasValidated`. |
| `adoptEngine(engine)` | Adopt an externally-managed `PathEngine` (e.g. from `restoreOrStart()`). The facade immediately reflects the engine's current state and forwards all subsequent events. |
| `snapshot()` | Synchronous read of the current `PathSnapshot \| null`. |

All navigation methods return `Promise<void>`; `validate()` returns `void`.

### Type parameter

`PathFacade` accepts an optional generic `PathFacade<TData>`. Because Angular's DI cannot carry generics at runtime, narrow it with a cast at the injection site:

```typescript
const facade = inject(PathFacade) as PathFacade<MyData>;
facade.snapshot()?.data.name; // typed as string (or whatever MyData defines)
```

---

## `usePathContext()` — recommended API for step components

`usePathContext()` is the recommended way to access the path engine from inside step components and forms. It resolves the `PathFacade` from the nearest injector in the tree and returns a clean, signal-based interface.

```typescript
import { usePathContext } from "@daltonr/pathwrite-angular";

@Component({
  selector: "app-details-step",
  standalone: true,
  template: `
    @if (path.snapshot(); as s) {
      <input
        [value]="s.data.firstName ?? ''"
        (input)="path.setData('firstName', $any($event.target).value)"
      />
      @if (s.hasAttemptedNext && s.fieldErrors['firstName']) {
        <p class="error">{{ s.fieldErrors['firstName'] }}</p>
      }
    }
  `
})
export class DetailsStepComponent {
  protected readonly path = usePathContext<ApplicationData>();
}
```

### `usePathContext()` return value

| Member | Type | Description |
|--------|------|-------------|
| `snapshot` | `Signal<PathSnapshot \| null>` | Current path snapshot as a signal. `null` when no path is active. |
| `start(path, data?)` | `Promise<void>` | Start or restart a path. |
| `restart()` | `Promise<void>` | Tear down any active path and restart the root path with the `initialData` from the original `start()`. Takes no arguments. |
| `startSubPath(path, data?, meta?)` | `Promise<void>` | Push a sub-path onto the stack. |
| `next()` | `Promise<void>` | Advance one step. |
| `previous()` | `Promise<void>` | Go back one step. |
| `cancel()` | `Promise<void>` | Cancel the active path. |
| `setData(key, value)` | `Promise<void>` | Update a single data field. Type-safe when `TData` is specified. |
| `resetStep()` | `Promise<void>` | Restore the current step's data to what it was when the step was entered. No hooks run. |
| `goToStep(stepId, options?)` | `Promise<void>` | Jump to a step by ID (no guard check). |
| `goToStepChecked(stepId, options?)` | `Promise<void>` | Jump to a step by ID (guard-checked). |
| `retry()` | `Promise<void>` | Re-issue the navigation that set `snapshot().error`, from the start: its guard and hooks run again. |
| `suspend()` | `Promise<void>` | Pause with intent to return, preserving all state. Emits `suspended`. |
| `validate()` | `void` | Mark the engine validated so every step shows inline errors without navigating. |
| `services` | `TServices` | Services object passed to the nearest `<pw-shell>` via `[services]`. |
| `showErrors` | `Signal<boolean>` | Whether to show field errors now: true once the user has attempted Next, after `validate()`, or while the shell's `[validateWhen]` input is true. Gate inline errors on it. |

### Reading step data without local state

Rather than maintaining a local copy of form values, read directly from the signal in a computed getter. Angular tracks the signal read during template evaluation and re-renders automatically on any engine update (including back-navigation):

```typescript
export class DetailsStepComponent {
  protected readonly path = usePathContext<ApplicationData>();

  protected get data(): ApplicationData {
    return (this.path.snapshot()?.data ?? {}) as ApplicationData;
  }
}
```

### Passing services to step components

Use the `[services]` input on `<pw-shell>` to inject shared dependencies (API clients, feature flags, etc.) into every step component without prop-drilling. Pass your services interface as the second generic to `usePathContext`:

```typescript
// In the wizard host component:
@Component({
  standalone: true,
  imports: [PathShellComponent, PathStepDirective],
  template: `
    <!-- hiringPath.id === "hiring" -->
    <pw-shell [path]="hiringPath" [services]="svc">
      <ng-template pwStep="hiring:details"><app-details /></ng-template>
      <ng-template pwStep="hiring:review"><app-review /></ng-template>
    </pw-shell>
  `
})
export class HiringWizardComponent {
  protected readonly hiringPath = hiringPath;
  protected readonly svc: HiringServices = { api: inject(HiringApi) };
}

// In any step component:
export class DetailsStepComponent {
  protected readonly path = usePathContext<HiringData, HiringServices>();
  // this.path.services — typed as HiringServices
  submit() { this.path.services.api.save(this.path.snapshot()?.data); }
}
```

### Nested shells — wiring `validateWhen` in Angular

When an inner `<pw-shell>` is nested inside a step of an outer `<pw-shell>`, propagate the outer shell's `hasAttemptedNext` into the inner shell's `[validateWhen]` input. When the user tries to submit the outer shell, the inner shell's summary and its steps show all their errors at once. Inside the inner shell, step components gate their errors on `usePathContext().showErrors()`:

```typescript
@Component({
  selector: "app-contact-step",
  standalone: true,
  imports: [PathShellComponent, PathStepDirective],
  template: `
    <!-- contactTabsPath.id === "contact-tabs" -->
    <pw-shell
      [path]="contactTabsPath"
      [layout]="'tabs'"
      [validateWhen]="outerSnap()?.hasAttemptedNext ?? false"
    >
      <ng-template pwStep="contact-tabs:name"><app-name-tab /></ng-template>
      <ng-template pwStep="contact-tabs:address"><app-address-tab /></ng-template>
    </pw-shell>
  `
})
export class ContactStepComponent {
  protected readonly outerPath = usePathContext<ApplicationData>();
  protected readonly outerSnap = this.outerPath.snapshot;
  protected readonly contactTabsPath = contactTabsPath;
}
```


---

### Type-safe `setData` with a key variable

With a `type` alias for the data, a variable of type `keyof ApplicationData` works as the key. In code that is generic over the data type, use `string & keyof TData`, because `keyof TData` could include `number` and `symbol`, which `setData` does not accept:

```typescript
// ❌ keyof TData could include number and symbol
function update<TData extends PathData, K extends keyof TData>(facade: PathFacade<TData>, field: K, value: TData[K]) {
  facade.setData(field, value); // TS error
}

// ✅ Correct
function updateField<TData extends PathData, K extends string & keyof TData>(facade: PathFacade<TData>, field: K, value: TData[K]) {
  facade.setData(field, value);
}
```


### Reactive forms — `syncFormGroup()`

`syncFormGroup(facade, formGroup, destroyRef?)` mirrors every control of an Angular `FormGroup` into the engine via `setData`, so `canMoveNext` guards and `fieldErrors` evaluate against the live form state:

- Writes `getRawValue()` to the facade immediately (disabled controls included), then re-applies it on every `valueChanges` emission.
- Skips writes while no path is active, so it is safe to call before or after `facade.start()`.
- Returns a cleanup function; pass a `DestroyRef` to unsubscribe automatically when the component is destroyed.

```typescript
import { DestroyRef, inject } from "@angular/core";
import { FormControl, FormGroup, Validators } from "@angular/forms";
import { PathFacade, syncFormGroup } from "@daltonr/pathwrite-angular";

export class DetailsStepComponent implements OnInit {
  private readonly facade = inject(PathFacade) as PathFacade<ApplicationData>;
  protected readonly form = new FormGroup({
    firstName: new FormControl("", Validators.required),
    email:     new FormControl(""),
  });

  ngOnInit() {
    syncFormGroup(this.facade, this.form, inject(DestroyRef));
  }
}
```

`syncFormGroup` only needs an object with `getRawValue()` and `valueChanges` (the `FormGroupLike` interface), so `@angular/forms` is not imported by the adapter itself.

---

## `<pw-shell>` — default UI component

The Angular shell component renders a progress indicator, step content area, validation messages, and navigation buttons. Step content is provided via `<ng-template pwStep="<pathId>:<stepId>">` directives.

### Basic usage

```typescript
import { Component } from "@angular/core";
import {
  PathShellComponent,
  PathStepDirective,
} from "@daltonr/pathwrite-angular/shell";
import { applicationPath } from "./application-path";

@Component({
  standalone: true,
  imports: [PathShellComponent, PathStepDirective],
  template: `
    <!-- applicationPath.id === "job-application" -->
    <pw-shell
      [path]="path"
      [initialData]="{ firstName: '', email: '', coverNote: '' }"
      (complete)="onDone($event)"
    >
      <ng-template pwStep="job-application:details">
        <app-details-step />
      </ng-template>

      <ng-template pwStep="job-application:cover-note">
        <app-cover-note-step />
      </ng-template>
    </pw-shell>
  `
})
export class JobApplicationComponent {
  protected readonly path = applicationPath;
  protected onDone(data: PathData): void {
    console.log("Application submitted:", data);
  }
}
```

Each `<ng-template pwStep="<pathId>:<stepId>">` is rendered when it matches the active step: `pathId` is the `id` of the path the step belongs to, `stepId` the step's `id` — for a StepChoice, the selected inner step's `id` (`snapshot.formId`), not the choice's own. Templates for sub-path steps go inside the same `<pw-shell>`, keyed by the sub-path's `id`, so a parent and a sub-path can each have a `details` step with its own content.

### Inputs

| Input | Type | Default | Description |
|-------|------|---------|-------------|
| `path` | `PathDefinition` | — | The path definition to drive. Required unless `[engine]` is provided. |
| `initialData` | `PathData` | `{}` | Initial data passed to `facade.start()` when the shell starts its path; not used when it restores one under `restoreKey`. |
| `engine` | `PathEngine` | — | An externally-managed engine (e.g. from `restoreOrStart()`). When provided, `autoStart` is suppressed. Use `@if (engine)` to gate mounting until the engine is ready. May be provided after mount (e.g. once an async `restoreOrStart()` resolves): the shell adopts it, re-subscribing and re-seeding from the new engine. Set `autoStart` to `false` if the shell should not start its own path in the meantime. |
| `restoreKey` | `string` | — | Keep this shell's state in the nearest outer `<pw-shell>`'s data under this key, as `{ data, serializedState }` (`RestoreKeyValue`), updated on every change. On remount the shell restores from `serializedState`: same step, data and attempted state, and no `onEnter` / `onLeave` re-runs. An open sub-path is reopened too, if the path lists it in `subPaths`. The outer path reads inner values from `data[restoreKey].data`. Without usable stored state (none yet, a value written before 0.13, or a definition the state no longer fits), the shell starts afresh from `initialData`. No-op on a shell with no outer `<pw-shell>`. |
| `autoStart` | `boolean` | `true` | Start the path automatically on `ngOnInit`. Ignored when `[engine]` is provided. |
| `labels` | `ShellLabelsProp` | English | The shell's own texts, for wording or translation: `{ next: "Continue", cancel: "Exit" }`. Any you leave out stay in English. A function of the snapshot gives different ones for each path or step. See [every label](../../developer-guide/02-adapters.md#labels). |
| `confirm` | `(message: string, snapshot: PathSnapshot) => boolean \| Promise<boolean>` | — | Your own dialog for a path with a [`confirmCancel`](../../developer-guide/02-adapters.md#confirming-a-cancel) question, in place of the shell's Keep / Discard panel. Only `true` cancels. |
| `hideCancel` | `boolean` | `false` | Hide the Cancel button. |
| `hideProgress` | `boolean` | `false` | Hide the progress indicator. Also hidden automatically for single-step top-level paths. |
| `hideFooter` | `boolean` | `false` | Hide the footer (navigation buttons). The error panel is still shown on async failure. |
| `validateWhen` | `boolean` | `false` | While `true` (including already at mount), the shell's summary and its steps show errors before the user attempts Next; step components read `usePathContext().showErrors()`. Bind to the outer snapshot's `hasAttemptedNext` when this shell is nested inside a step of an outer shell. It does not change the engine. |
| `layout` | `"wizard" \| "form" \| "auto" \| "tabs"` | `"auto"` | `"wizard"`: Back on left, Cancel+Submit on right. `"form"`: Cancel on left, Submit on right, no Back. `"tabs"`: No progress header or footer — for tabbed interfaces. `"auto"` picks `"form"` for single-step paths. |
| `validationDisplay` | `"summary" \| "inline" \| "both"` | `"summary"` | Where `fieldErrors` are rendered. `"inline"` suppresses the shell's list so step components render errors themselves. It also suppresses warnings and `blockingError`, so render those too. |
| `progressLayout` | `"merged" \| "split" \| "rootOnly" \| "activeOnly"` | `"merged"` | How the root and sub-path progress bars are arranged while a sub-path is active. |
| `services` | `unknown` | `null` | Services object made available to step components via `usePathContext<TData, TServices>().services`. |

The package README ([packages/angular-adapter/README.md](../../../packages/angular-adapter/README.md)) is the canonical reference for these inputs.

### Outputs

| Output | Payload | Description |
|--------|---------|-------------|
| `(complete)` | `PathData` | Emitted when the path finishes naturally. |
| `(cancel)` | `PathData` | Emitted when the path is cancelled. |
| `(event)` | `PathEvent` | Emitted for every engine event. |

### Customising the header and footer

Use `pwShellHeader` and `pwShellFooter` directives on `<ng-template>` elements inside the shell to replace the built-in sections:

```typescript
import {
  PathShellComponent,
  PathStepDirective,
  PathShellHeaderDirective,
  PathShellFooterDirective,
} from "@daltonr/pathwrite-angular/shell";

@Component({
  standalone: true,
  imports: [PathShellComponent, PathStepDirective, PathShellHeaderDirective, PathShellFooterDirective],
  template: `
    <!-- myPath.id === "job-application" -->
    <pw-shell [path]="myPath">
      <ng-template pwShellHeader let-s>
        <p>Step {{ s.stepIndex + 1 }} of {{ s.stepCount }} — {{ s.stepTitle }}</p>
      </ng-template>

      <ng-template pwShellFooter let-s let-actions="actions">
        <button (click)="actions.previous()" [disabled]="s.isFirstStep || s.pending !== null">
          Back
        </button>
        <button (click)="actions.next()" [disabled]="s.pending !== null">
          {{ s.isLastStep && s.nestingLevel === 0 ? 'Submit' : 'Continue' }}
        </button>
      </ng-template>

      <ng-template pwStep="job-application:details"><app-details-step /></ng-template>
      <ng-template pwStep="job-application:cover-note"><app-cover-note-step /></ng-template>
    </pw-shell>
  `
})
export class MyComponent {
  protected readonly myPath = myPath;
}
```

`actions` (`PathShellActions`) contains: `next`, `previous`, `cancel`, `goToStep`, `goToStepChecked`, `setData`, `restart`, `retry`, `suspend`. All return `Promise<void>`. A custom `pwShellHeader` is the only progress shown, inside sub-paths and above the completion panel too. It is shown even for single-step paths, and hidden under `hideProgress` or `layout="tabs"`.

With `strictTemplates`, Angular checks the names you use on the snapshot and on `actions`. It does not check `s.data`, because a template cannot be told your data type. For typed data, render a component there that calls `usePathContext<ApplicationData>()`.

### Customising the completion panel

With the default `completionBehaviour: "stayOnFinal"`, `<pw-shell>` shows an "All done." panel with a Start over button once `snapshot.status === "completed"`. Replace it with a `pwShellCompletion` template (`PathShellCompletionDirective`); the completed `PathSnapshot` is the implicit template context. To restart from inside the template, use a template reference to the shell:

```typescript
import { PathShellComponent, PathStepDirective, PathShellCompletionDirective } from "@daltonr/pathwrite-angular/shell";

@Component({
  standalone: true,
  imports: [PathShellComponent, PathStepDirective, PathShellCompletionDirective],
  template: `
    <!-- myPath.id === "job-application" -->
    <pw-shell #shell [path]="myPath">
      <ng-template pwShellCompletion let-s>
        <h2>Thanks, {{ s.data.firstName }}!</h2>
        <button (click)="shell.restart()">Start over</button>
      </ng-template>
      <ng-template pwStep="job-application:details"><app-details-step /></ng-template>
    </pw-shell>
  `
})
export class MyComponent {
  protected readonly myPath = myPath;
}
```

### Context sharing inside `<pw-shell>`

`PathShellComponent` provides a `PathFacade` instance in its own `providers` array and passes its component-level `Injector` to every step template via `ngTemplateOutletInjector`. Step components resolve the shell's `PathFacade` via `inject()` — no extra provider setup required:

```typescript
@Component({
  selector: "app-details-step",
  standalone: true,
  // ✅ No providers: [PathFacade] here — usePathContext() resolves the shell's instance
  template: `
    <input
      [value]="path.snapshot()?.data?.firstName ?? ''"
      (input)="path.setData('firstName', $any($event.target).value)"
    />
  `
})
export class DetailsStepComponent {
  protected readonly path = usePathContext<ApplicationData>();
}
```

The parent component hosting `<pw-shell>` does **not** need its own `PathFacade` provider when using the shell.

> **Gotcha — do NOT add `providers: [PathFacade]` to step components.**
>
> Angular's injector tree scopes a `PathFacade` to the subtree of whichever component declares `providers: [PathFacade]`. Adding it to a step component creates a **second, disconnected `PathFacade` instance** with no active engine. `usePathContext()` (or `inject(PathFacade)`) inside that component will resolve the local instance — not the shell's — so `snapshot()` will always be `null` and navigation calls will be no-ops. If you see a step that never renders, this is the most likely cause.

---

## Complete example

A two-step job-application form. Step one collects personal details with `fieldErrors` validation. Step two uses `usePathContext()` to read and update state.

```typescript
// application-path.ts
import type { PathDefinition } from "@daltonr/pathwrite-angular";

export type ApplicationData = {
  firstName: string;
  email: string;
  coverNote: string;
};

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

```typescript
// details-step.component.ts
import { Component } from "@angular/core";
import { usePathContext } from "@daltonr/pathwrite-angular";
import type { ApplicationData } from "./application-path";

@Component({
  selector: "app-details-step",
  standalone: true,
  template: `
    @if (path.snapshot(); as s) {
      <div>
        <label for="firstName">First name</label>
        <input
          id="firstName"
          [value]="s.data['firstName'] ?? ''"
          (input)="path.setData('firstName', $any($event.target).value)"
        />
        @if (s.hasAttemptedNext && s.fieldErrors['firstName']) {
          <p class="error">{{ s.fieldErrors['firstName'] }}</p>
        }
      </div>
      <div>
        <label for="email">Email</label>
        <input
          id="email"
          type="email"
          [value]="s.data['email'] ?? ''"
          (input)="path.setData('email', $any($event.target).value)"
        />
        @if (s.hasAttemptedNext && s.fieldErrors['email']) {
          <p class="error">{{ s.fieldErrors['email'] }}</p>
        }
      </div>
    }
  `
})
export class DetailsStepComponent {
  protected readonly path = usePathContext<ApplicationData>();
}
```

```typescript
// cover-note-step.component.ts
import { Component } from "@angular/core";
import { usePathContext } from "@daltonr/pathwrite-angular";
import type { ApplicationData } from "./application-path";

@Component({
  selector: "app-cover-note-step",
  standalone: true,
  template: `
    @if (path.snapshot(); as s) {
      <label for="coverNote">Cover note</label>
      <textarea
        id="coverNote"
        rows="6"
        [value]="s.data['coverNote'] ?? ''"
        (input)="path.setData('coverNote', $any($event.target).value)"
        placeholder="Tell us why you're a great fit..."
      ></textarea>
      @if (s.hasAttemptedNext && s.fieldErrors['coverNote']) {
        <p class="error">{{ s.fieldErrors['coverNote'] }}</p>
      }
    }
  `
})
export class CoverNoteStepComponent {
  protected readonly path = usePathContext<ApplicationData>();
}
```

```typescript
// job-application.component.ts — host component
import { Component } from "@angular/core";
import {
  PathShellComponent,
  PathStepDirective,
} from "@daltonr/pathwrite-angular/shell";
import type { PathData } from "@daltonr/pathwrite-angular";
import { applicationPath } from "./application-path";
import { DetailsStepComponent } from "./details-step.component";
import { CoverNoteStepComponent } from "./cover-note-step.component";

@Component({
  standalone: true,
  imports: [PathShellComponent, PathStepDirective, DetailsStepComponent, CoverNoteStepComponent],
  template: `
    <!-- applicationPath.id === "job-application" -->
    <pw-shell
      [path]="path"
      [initialData]="{ firstName: '', email: '', coverNote: '' }"
      [validationDisplay]="'inline'"
      (complete)="onDone($event)"
    >
      <ng-template pwStep="job-application:details">
        <app-details-step />
      </ng-template>
      <ng-template pwStep="job-application:cover-note">
        <app-cover-note-step />
      </ng-template>
    </pw-shell>
  `
})
export class JobApplicationComponent {
  protected readonly path = applicationPath;
  protected onDone(data: PathData): void {
    console.log("Application submitted:", data);
  }
}
```

**What this demonstrates:**

- `fieldErrors` on each step, which blocks Next with no explicit guard.
- `snapshot.hasAttemptedNext` gates inline error display.
- `usePathContext()` in step components — resolves the shell's `PathFacade` automatically via DI; no `providers: [PathFacade]` needed in step components.
- `validationDisplay="inline"` suppresses the shell's summary list so step components render their own inline errors.

---

## Resetting the path

**Option 1 — Toggle mount** (simplest):

```typescript
@Component({
  standalone: true,
  imports: [PathShellComponent, PathStepDirective],
  template: `
    <!-- myPath.id === "job-application" -->
    @if (isActive) {
      <pw-shell [path]="myPath" (complete)="isActive = false" (cancel)="isActive = false">
        <ng-template pwStep="job-application:details"><app-details-step /></ng-template>
      </pw-shell>
    } @else {
      <button (click)="isActive = true">Try Again</button>
    }
  `
})
export class MyComponent {
  protected readonly myPath = myPath;
  protected isActive = true;
}
```

**Option 2 — `@ViewChild` + `restart()`** (in-place, no unmount):

```typescript
@Component({
  standalone: true,
  imports: [PathShellComponent, PathStepDirective],
  template: `
    <!-- myPath.id === "job-application" -->
    <pw-shell #shell [path]="myPath" (complete)="onDone($event)">
      <ng-template pwStep="job-application:details"><app-details-step /></ng-template>
    </pw-shell>
    <button (click)="shell.restart()">Start Over</button>
  `
})
export class MyComponent {
  protected readonly myPath = myPath;
  @ViewChild("shell", { read: PathShellComponent }) shell!: PathShellComponent;

  protected onDone(data: PathData): void {
    console.log("Done:", data);
  }
}
```

`restart()` takes no arguments — it restarts the shell's path with its original `[initialData]` without destroying the component.

© 2026 Devjoy Ltd. MIT License.
