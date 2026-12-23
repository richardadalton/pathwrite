export type PathData = Record<string, unknown>;

/**
 * The return type of a `fieldErrors` hook. Each key is a field ID; the value
 * is an error string, or `undefined` / omitted to indicate no error for that field.
 *
 * Use `"_"` as a key for form-level errors that don't belong to a specific field:
 * ```typescript
 * { _: "You must accept the terms and conditions." }
 * ```
 */
export type FieldErrors = Record<string, string | undefined>;

/**
 * The return type of a `canMoveNext` or `canMovePrevious` guard.
 *
 * - `true` — allow navigation
 * - `{ allowed: false }` — block silently (no message)
 * - `{ allowed: false, reason: "..." }` — block with a message; the shell surfaces
 *   this as `snapshot.blockingError` between the step content and the nav buttons
 *
 * A plain boolean is the short form: `true` allows, `false` blocks with no
 * reason. The object form carries a `reason` that surfaces as
 * `snapshot.blockingError`; `reason` is ignored when `allowed` is `true`.
 *
 * @example
 * ```typescript
 * canMoveNext: async ({ data }) => {
 *   const result = await checkEligibility(data.applicantId);
 *   if (!result.eligible) return { allowed: false, reason: result.reason };
 *   return true;
 * }
 * ```
 */
export type GuardResult = boolean | { allowed: boolean; reason?: string | null };

export interface SerializedPathState {
  version: 1;
  pathId: string;
  currentStepIndex: number;
  data: PathData;
  visitedStepIds: string[];
  /**
   * Steps on which `next()` (or `goToStep` with `validateOnLeave`) has been
   * called — drives `snapshot.hasAttemptedNext`. Absent from states exported
   * by older versions — falls back to none.
   */
  attemptedStepIds?: string[];
  /**
   * Steps whose `shouldSkip` resolved `true` on the last pass — drives
   * `snapshot.stepCount` / `progress` before the first navigation after a
   * restore. Absent from older states — falls back to none (every step is
   * counted until the next navigation re-evaluates `shouldSkip`).
   */
  skippedStepIds?: string[];
  subPathMeta?: Record<string, unknown>;
  stepEntryData?: PathData;
  stepEnteredAt?: number;
  pathStack: Array<{
    pathId: string;
    currentStepIndex: number;
    data: PathData;
    visitedStepIds: string[];
    attemptedStepIds?: string[];
    skippedStepIds?: string[];
    subPathMeta?: Record<string, unknown>;
    stepEntryData?: PathData;
    stepEnteredAt?: number;
  }>;
  _status: PathStatus;
  /** `snapshot.hasValidated` at export time. Absent from older states — falls back to `false`. */
  hasValidated?: boolean;
  /** `snapshot.blockingError` at export time. Absent from older states — falls back to `null`. */
  blockingError?: string | null;
  /**
   * The `initialData` the root path was started with. `restart()` (and
   * `completionBehaviour: "reset"`) reset to this after a `fromState()` restore.
   * Absent from states exported by older versions — falls back to `{}`.
   */
  initialData?: PathData;
}

/**
 * What a nested `PathShell` with `restoreKey` stores under `data[restoreKey]`
 * in the outer path: the inner path's data, for the outer path to read, and
 * the inner engine's `exportState()`, which the shell restores from when it
 * remounts.
 */
export interface RestoreKeyValue<TData extends PathData = PathData> {
  data: TData;
  serializedState: SerializedPathState;
}

/**
 * The interface every path state store must implement.
 *
 * `HttpStore` from `@daltonr/pathwrite-store` is the reference
 * implementation. Any backend — MongoDB, Redis, localStorage, etc. —
 * implements this interface and works with `persistence` and
 * `restoreOrStart` without any other changes.
 */
export interface PathStore {
  save(key: string, state: SerializedPathState): Promise<void>;
  load(key: string): Promise<SerializedPathState | null>;
  delete(key: string): Promise<void>;
}

export interface PathStepContext<TData extends PathData = PathData> {
  readonly pathId: string;
  readonly stepId: string;
  /**
   * A shallow copy of the path data. Return a patch to change it. Nested
   * objects and arrays are shared with the engine (`Readonly` is top-level
   * only), so mutating one in place changes committed data at once, and a
   * navigation that then fails does not undo it. Patch with a new object
   * instead: `{ address: { ...data.address, city } }`.
   */
  readonly data: Readonly<TData>;
  /**
   * `true` the first time this step is entered within the current path
   * instance. `false` on all subsequent re-entries (e.g. navigating back
   * then forward again). Use inside `onEnter` to distinguish initialisation
   * from re-entry so you don't accidentally overwrite data the user has
   * already filled in.
   */
  readonly isFirstEntry: boolean;
}

/**
 * A conditional step selection placed in a path's `steps` array in place of a
 * single `PathStep`. When the engine reaches a `StepChoice` it calls `select`
 * to decide which of the bundled `steps` to activate. The chosen step is then
 * treated exactly like any other step — its hooks, guards, and validation all
 * apply normally.
 *
 * `StepChoice` has its own `id` (used for progress tracking and `goToStep`)
 * while `formId` on the snapshot exposes which inner step was selected, so the
 * UI can render the right component.
 *
 * @example
 * ```typescript
 * {
 *   id: "contact-details",
 *   select: ({ data }) => data.accountType === "company" ? "company" : "individual",
 *   steps: [
 *     {
 *       id: "individual",
 *       fieldErrors: ({ data }) => ({ name: !data.name ? "Required." : undefined }),
 *     },
 *     {
 *       id: "company",
 *       fieldErrors: ({ data }) => ({ companyName: !data.companyName ? "Required." : undefined }),
 *     },
 *   ],
 * }
 * ```
 */
export interface StepChoice<TData extends PathData = PathData> {
  id: string;
  title?: string;
  meta?: Record<string, unknown>;
  /** Called on step entry. Return the `id` of the step to activate. Throws if the returned id is not found in `steps`. */
  select(ctx: PathStepContext<TData>): string;
  steps: PathStep<TData>[];
  /** When `true`, the engine skips this choice slot entirely (same semantics as `PathStep.shouldSkip`). */
  shouldSkip?(ctx: PathStepContext<TData>): boolean | Promise<boolean>;
}

export interface PathStep<TData extends PathData = PathData> {
  id: string;
  title?: string;
  meta?: Record<string, unknown>;
  shouldSkip?(ctx: PathStepContext<TData>): boolean | Promise<boolean>;
  canMoveNext?(ctx: PathStepContext<TData>): GuardResult | Promise<GuardResult>;
  canMovePrevious?(ctx: PathStepContext<TData>): GuardResult | Promise<GuardResult>;
  /**
   * Returns a map of field ID → error message explaining why the step is not
   * yet valid. The shell displays these messages below the step content (labeled
   * by field name) so consumers do not need to duplicate validation logic in
   * the template. Return `undefined` for a field to indicate no error.
   *
   * When `fieldErrors` is provided and `canMoveNext` is **not**, `next()`
   * treats the step as blocked while any message is present, eliminating the
   * need to express the same logic twice.
   *
   * Evaluated synchronously on every snapshot; async functions default to `{}`.
   *
   * @example
   * ```typescript
   * fieldErrors: ({ data }) => ({
   *   name:  !data.name?.trim()        ? "Required."             : undefined,
   *   email: !isValidEmail(data.email) ? "Invalid email address." : undefined,
   * })
   * ```
   */
  fieldErrors?(ctx: PathStepContext<TData>): FieldErrors;
  /**
   * Returns a map of field ID → warning message for non-blocking advisories.
   * Same shape as `fieldErrors`, but warnings never affect `canMoveNext` —
   * they are purely informational. Shells render them in amber/yellow instead
   * of red.
   *
   * Evaluated synchronously on every snapshot; async functions default to `{}`.
   *
   * @example
   * ```typescript
   * fieldWarnings: ({ data }) => ({
   *   email: looksLikeTypo(data.email) ? "Did you mean gmail.com?" : undefined,
   * })
   * ```
   */
  fieldWarnings?(ctx: PathStepContext<TData>): FieldErrors;
  onEnter?(ctx: PathStepContext<TData>): Partial<TData> | void | Promise<Partial<TData> | void>;
  onLeave?(ctx: PathStepContext<TData>): Partial<TData> | void | Promise<Partial<TData> | void>;
  /**
   * Called on the parent step when a sub-path completes naturally (user
   * reached the last step). Receives the sub-path ID, its final data, the
   * parent step context, and the optional `meta` object that was passed to
   * `startSubPath()` for correlation (e.g. a collection item index).
   */
  onSubPathComplete?(
    subPathId: string,
    subPathData: PathData,
    ctx: PathStepContext<TData>,
    meta?: Record<string, unknown>
  ): Partial<TData> | void | Promise<Partial<TData> | void>;
  /**
   * Called on the parent step when a sub-path is cancelled — either via an
   * explicit `cancel()` call or by pressing Back on the sub-path's first step.
   * Receives the sub-path ID, its data at time of cancellation, the parent
   * step context, and the optional `meta` passed to `startSubPath()`.
   * Return a patch to update the parent path's data (e.g. to record a
   * "skipped" or "declined" outcome).
   */
  onSubPathCancel?(
    subPathId: string,
    subPathData: PathData,
    ctx: PathStepContext<TData>,
    meta?: Record<string, unknown>
  ): Partial<TData> | void | Promise<Partial<TData> | void>;
}

export interface PathDefinition<TData extends PathData = PathData> {
  id: string;
  title?: string;
  steps: (PathStep<TData> | StepChoice<TData>)[];
  /**
   * Optional callback invoked when this path completes (i.e. the user
   * reaches the end of the last step). Receives the final path data.
   * Only called for top-level paths — sub-path completion is handled by
   * the parent step's `onSubPathComplete` hook.
   */
  onComplete?(data: TData): void | Promise<void>;
  /**
   * Optional callback invoked when this path is cancelled. Receives the
   * path data at the time of cancellation. Only called for top-level paths —
   * sub-path cancellation is handled by the parent step's `onSubPathCancel` hook.
   */
  onCancel?(data: TData): void | Promise<void>;
  /**
   * The question a shell asks before its Cancel button cancels this path, such
   * as `"Discard this application?"`. Without it, Cancel is immediate. A
   * sub-path is asked about only if its own definition says so.
   *
   * The engine does not act on it: `cancel()` never asks. See
   * `confirmThenCancel()`.
   */
  confirmCancel?: string;
  /**
   * Controls what happens after the path completes (i.e. after `onComplete` resolves).
   *
   * - `"stayOnFinal"` *(default)* — the engine remains on the last step with
   *   `snapshot.status === "completed"`. The shell renders the completion panel.
   *   Call `restart()` to begin the flow again.
   * - `"reset"` — the engine automatically restarts from step 1 with `initialData`
   *   after completion. No null snapshot at any point. Ideal for repeating flows
   *   such as kiosk surveys or repeated data-entry forms.
   * - `"dismiss"` — legacy behaviour. `snapshot()` returns `null` after completion
   *   and the shell shows its "No active path" empty state. Use when your `onComplete`
   *   always navigates away so the component unmounts before re-rendering.
   */
  completionBehaviour?: "stayOnFinal" | "reset" | "dismiss";
}

export type StepStatus = "completed" | "current" | "upcoming";

/**
 * The engine's settled state. Exposed as `snapshot.status`.
 *
 * | Status      | Meaning                                                        |
 * |-------------|----------------------------------------------------------------|
 * | `idle`      | On a step, waiting for user input                              |
 * | `completed` | The path finished and stays on its final step (`stayOnFinal`)  |
 * | `error`     | A navigation failed and committed nothing — see `snapshot.error` |
 *
 * A navigation in flight is not a status: it is described by
 * `snapshot.pending`, and the rest of the snapshot keeps showing the last
 * committed state until the navigation commits.
 */
export type PathStatus = "idle" | "completed" | "error";

/** The public operation a pending (or failed) navigation was started by. */
export type PendingAction =
  "start" | "startSubPath" | "next" | "previous" | "goToStep" | "goToStepChecked" | "cancel";

/**
 * The stage a pending navigation is in, and the stage a failed one failed in
 * (`snapshot.error.phase`).
 *
 * | Phase        | Running                                                |
 * |--------------|--------------------------------------------------------|
 * | `validating` | `canMoveNext` / `canMovePrevious`                      |
 * | `leaving`    | `onLeave`, or a parent step's `onSubPathCancel`        |
 * | `entering`   | `shouldSkip` and `onEnter` of the step being entered   |
 * | `completing` | `onComplete`, or a parent step's `onSubPathComplete`   |
 */
export type PendingPhase = "validating" | "leaving" | "entering" | "completing";

/** A navigation in flight. `null` on `snapshot.pending` when the engine is settled. */
export interface PendingNavigation {
  action: PendingAction;
  phase: PendingPhase;
}

export interface StepSummary {
  id: string;
  title?: string;
  meta?: Record<string, unknown>;
  status: StepStatus;
}

/**
 * Controls how the shell renders progress bars when a sub-path is active.
 *
 * | Value          | Behaviour                                                              |
 * |----------------|------------------------------------------------------------------------|
 * | `"merged"`     | Root and sub-path bars in one card (default)                           |
 * | `"split"`      | Root and sub-path bars as separate cards                               |
 * | `"rootOnly"`   | Only the root bar — sub-path bar hidden                                |
 * | `"activeOnly"` | Only the active (sub-path) bar — root bar hidden (pre-v0.7 behaviour) |
 */
export type ProgressLayout = "merged" | "split" | "rootOnly" | "activeOnly";

/**
 * Summary of the root (top-level) path's progress. Present on `PathSnapshot`
 * only when `nestingLevel > 0` — i.e. a sub-path is active.
 *
 * Shells use this to keep the top-level progress bar visible while navigating
 * a sub-path, so users never lose sight of where they are in the main flow.
 */
export interface RootProgress {
  pathId: string;
  stepIndex: number;
  stepCount: number;
  progress: number;
  steps: StepSummary[];
}

export interface PathSnapshot<TData extends PathData = PathData> {
  pathId: string;
  /**
   * Identifies this run of the path. A path or sub-path gets a new one each
   * time it starts, and keeps it until it ends, so it tells apart two runs that
   * share a `pathId`. Unique across engines on the page. Not saved: a restored
   * path has a new one. Do not render it, as a server and a browser would differ.
   */
  runId: number;
  /** The active path's `confirmCancel` question, if its definition has one. */
  confirmCancel?: string;
  stepId: string;
  stepTitle?: string;
  stepMeta?: Record<string, unknown>;
  /**
   * The `id` of the selected inner `PathStep` when the current position in
   * the path is a `StepChoice`. `undefined` for ordinary steps.
   * Use this to decide which form component to render.
   */
  formId?: string;
  stepIndex: number;
  stepCount: number;
  progress: number;
  steps: StepSummary[];
  isFirstStep: boolean;
  isLastStep: boolean;
  nestingLevel: number;
  /**
   * Progress summary of the root (top-level) path. Only present when
   * `nestingLevel > 0`. Shells use this to render a persistent top-level
   * progress bar above the sub-path's own progress bar.
   */
  rootProgress?: RootProgress;
  /**
   * The engine's settled state: `"idle"`, `"completed"` or `"error"`.
   * - `status === "error"` — show the retry / suspend error UI
   * - `status === "completed"` — the path finished (`completionBehaviour: "stayOnFinal"`)
   */
  status: PathStatus;
  /**
   * The navigation in flight, or `null` when the engine is settled. While it is
   * set, every other field still describes the last committed state: the step
   * the user is on, its data and its progress. The navigation becomes visible
   * all at once when it commits.
   *
   * Common patterns:
   * - `pending !== null` — disable the navigation buttons
   * - `pending?.phase === "validating"` — show "Checking…" on the Next button
   * - `pending?.phase === "entering"` — show that the next step is loading
   */
  pending: PendingNavigation | null;
  /**
   * Structured error set when a navigation fails. `null` when no error is active.
   * A failed navigation commits nothing: the snapshot still shows the step the
   * user was on, and `retry()` re-issues the failed `action` from the start.
   *
   * `phase` identifies which stage failed so shells can adapt the message.
   * `retryCount` counts how many times the user has explicitly called `retry()` — starts at 0 on
   * first failure, increments on each retry. Use this to escalate from "Try again" to "Come back later".
   *
   * Cleared automatically when navigation succeeds or when `retry()` is called.
   */
  error: { message: string; action: PendingAction; phase: PendingPhase; retryCount: number } | null;
  /**
   * `true` when a `PathStore` is attached via `PathEngineOptions.hasPersistence`.
   * Shells use this to decide whether to promise the user that progress is saved
   * when showing the "come back later" escalation message.
   */
  hasPersistence: boolean;
  /** Whether the current step's `canMovePrevious` guard allows going back. Async guards default to `true`. */
  canMovePrevious: boolean;
  /**
   * True after `validate()` has been called on this engine (typically via a `PathRemote`
   * from an outer shell). Unlike `hasAttemptedNext`, this flag is global — it does not
   * reset when navigating between steps. Use this alongside `hasAttemptedNext` to gate
   * inline error display in nested/tabbed shells where all steps must show errors at once:
   *
   * ```ts
   * if (snapshot.hasAttemptedNext || snapshot.hasValidated) { // show errors }
   * ```
   */
  hasValidated: boolean;
  /**
   * True after the user has clicked Next / Submit on this step at least once,
   * regardless of whether navigation succeeded.
   *
   * This flag is **per-step and persistent** — navigating away and returning to
   * a step preserves the attempted state. If the user clicked Next on step A,
   * then navigated away and back, `hasAttemptedNext` is still `true` for step A.
   * The flag resets for all steps only on `start()` / `restart()`.
   *
   * Use this to gate inline field-error display so errors are hidden on first
   * render and only appear after the user has attempted to proceed:
   *
   * ```svelte
   * {#if snapshot.hasAttemptedNext && snapshot.fieldErrors.email}
   *   <span class="error">{snapshot.fieldErrors.email}</span>
   * {/if}
   * ```
   *
   * For tab mode, call `goToStep(id, { validateOnLeave: true })` to mark the
   * departing tab as attempted before switching, so errors surface when the user
   * returns to that tab without ever clicking Next.
   *
   * The shell itself uses this flag to gate its own automatic `fieldErrors`
   * summary rendering — errors are never shown before the first Next attempt.
   */
  hasAttemptedNext: boolean;
  /**
   * True if any data has changed since entering this step. Automatically computed
   * by comparing the current data to the snapshot taken on step entry. Resets to
   * `false` when navigating to a new step or calling `resetStep()`.
   *
   * Useful for "unsaved changes" warnings, disabling Save buttons until changes
   * are made, or styling forms to indicate modifications.
   *
   * ```typescript
   * {#if snapshot.isDirty}
   *   <span class="warning">You have unsaved changes</span>
   * {/if}
   * ```
   */
  isDirty: boolean;
  /**
   * Timestamp (from `Date.now()`) captured when the current step was entered.
   * Useful for analytics, timeout warnings, or computing how long a user has
   * been on a step.
   *
   * ```typescript
   * const durationMs = Date.now() - snapshot.stepEnteredAt;
   * const durationSec = Math.floor(durationMs / 1000);
   * ```
   *
   * Resets to a new timestamp each time the step is entered (including when
   * navigating back to a previously visited step).
   */
  stepEnteredAt: number;
  /**
   * A guard-level blocking message set when `canMoveNext` returns
   * `{ allowed: false, reason: "..." }`. `null` when there is no blocking message.
   *
   * Distinct from `fieldErrors` (field-attached) and `error` (async crash).
   * Shells render this between the step content and the navigation buttons.
   * Cleared automatically when the user successfully navigates to a new step.
   */
  blockingError: string | null;
  /**
   * Field-keyed validation messages for the current step. Empty object when there are none.
   * Use in step templates to render inline per-field errors: `snapshot.fieldErrors['email']`.
   * The shell also renders these automatically in a labeled summary box.
   * Use `"_"` as a key for form-level (non-field-specific) errors.
   */
  fieldErrors: Record<string, string>;
  /**
   * Field-keyed warning messages for the current step. Empty object when there are none.
   * Same shape as `fieldErrors` but purely informational — warnings never block navigation.
   * Shells render these in amber/yellow instead of red.
   * Use `"_"` as a key for form-level (non-field-specific) warnings.
   */
  fieldWarnings: Record<string, string>;
  data: TData;
}

/**
 * Identifies the public method that triggered a `stateChanged` event.
 */
export type StateChangeCause =
  | "start"
  | "next"
  | "previous"
  | "complete"
  | "goToStep"
  | "goToStepChecked"
  | "setData"
  | "resetStep"
  | "cancel"
  | "restart"
  | "suspend"
  | "validate";

export type PathEvent<TData extends PathData = PathData> =
  | { type: "stateChanged"; cause: StateChangeCause; snapshot: PathSnapshot<TData> }
  | { type: "completed"; pathId: string; data: PathData }
  | { type: "cancelled"; pathId: string; data: PathData }
  | { type: "suspended"; pathId: string; data: PathData }
  | {
      type: "resumed";
      resumedPathId: string;
      fromSubPathId: string;
      snapshot: PathSnapshot<TData>;
    };

/**
 * A function called on every engine event. Observers are registered at
 * construction time and receive every event for the lifetime of the engine.
 *
 * The second argument is the engine itself — useful when the observer needs to
 * read current state (e.g. calling `engine.exportState()` for persistence).
 *
 * ```typescript
 * const logger: PathObserver = (event) => console.log(event.type);
 * const persist: PathObserver = (event, engine) => { ... };
 * ```
 */
export type PathObserver<TData extends PathData = PathData> = (
  event: PathEvent<TData>,
  engine: PathEngine<TData>
) => void;

/**
 * Determines which engine events an observer should react to.
 *
 * | Strategy            | Triggers when                                              |
 * |---------------------|------------------------------------------------------------|
 * | `"onEveryChange"`   | Any settled `stateChanged` or `resumed`                    |
 * | `"onNext"`          | `next()` completes navigation *(default)*                  |
 * | `"onSubPathComplete"` | Sub-path finishes and the parent resumes                 |
 * | `"onComplete"`      | The entire path completes                                  |
 * | `"manual"`          | Never — caller decides when to act                        |
 */
export type ObserverStrategy = "onEveryChange" | "onNext" | "onSubPathComplete" | "onComplete" | "manual";

/**
 * Returns `true` when `event` matches the trigger condition for `strategy`.
 *
 * Use this in any `PathObserver` factory to centralise the
 * "which events should I react to?" decision so every observer
 * (HTTP, MongoDB, logger, analytics…) shares the same semantics.
 *
 * ```typescript
 * const observer: PathObserver = (event, engine) => {
 *   if (matchesStrategy(strategy, event)) doWork(engine);
 * };
 * ```
 */
export function matchesStrategy(strategy: ObserverStrategy, event: PathEvent): boolean {
  switch (strategy) {
    case "onEveryChange":
      // Only react once the engine has settled — stateChanged also fires on
      // every phase of a navigation in flight (`pending` set).
      return (
        (event.type === "stateChanged" &&
          event.snapshot.pending === null &&
          (event.snapshot.status === "idle" || event.snapshot.status === "error")) ||
        event.type === "resumed"
      );
    case "onNext":
      // "The user's position moved forward and settled." Besides next(),
      // that includes leaving a sub-path: completion emits only `resumed`
      // (no stateChanged), and a cancel back to the parent emits stateChanged
      // with cause "cancel". Without these, the last save is still *inside*
      // the sub-path and a restore drops the user back into a finished flow.
      if (event.type === "resumed") return true;
      return (
        event.type === "stateChanged" &&
        (event.cause === "next" || event.cause === "cancel") &&
        event.snapshot.pending === null &&
        (event.snapshot.status === "idle" || event.snapshot.status === "error")
      );
    case "onSubPathComplete":
      return event.type === "resumed";
    case "onComplete":
      return event.type === "completed";
    case "manual":
      return false;
  }
}

/**
 * Options accepted by the `PathEngine` constructor and `PathEngine.fromState()`.
 */
export interface PathEngineOptions<TData extends PathData = PathData> {
  /**
   * Zero or more observers to register before the first event fires.
   * Each observer is called synchronously on every engine event for the
   * lifetime of the engine. Observers cannot be removed; for removable
   * listeners use `engine.subscribe()`.
   */
  observers?: PathObserver<TData>[];
  /**
   * Set to `true` when a `PathStore` is attached and will persist path state.
   * Exposed as `snapshot.hasPersistence` so shells can honestly tell the user
   * their progress is saved when showing the "come back later" escalation message.
   */
  hasPersistence?: boolean;
}

interface ActivePath {
  /** See `PathSnapshot.runId`. A draft keeps its original's. */
  runId: number;
  definition: PathDefinition;
  currentStepIndex: number;
  data: PathData;
  visitedStepIds: Set<string>;
  subPathMeta?: Record<string, unknown>;
  /** Snapshot of data taken when the current step was entered. Used by resetStep(). */
  stepEntryData: PathData;
  /** Timestamp (Date.now()) captured when the current step was entered. */
  stepEnteredAt: number;
  /** The selected inner step when the current slot is a StepChoice. Cached on entry. */
  resolvedChoiceStep?: PathStep;
  /** Step IDs that have been confirmed skipped via shouldSkip during navigation. Used for accurate stepCount / progress in snapshots. */
  resolvedSkips: Set<string>;
  /**
   * Step IDs (within this path instance) the user has tried to advance from.
   * Backs `snapshot.hasAttemptedNext`. Lives on the instance so that a fresh
   * launch of the same sub-path starts clean, and so that a parent and a
   * sub-path whose steps share an id never see each other's attempts.
   */
  attemptedNextSteps: Set<string>;
}

let lastRunId = 0;
const newRunId = () => ++lastRunId;

function isStepChoice(item: PathStep | StepChoice): item is StepChoice {
  return "select" in item && "steps" in item;
}

/**
 * Converts a camelCase or lowercase field key to a display label.
 * `"firstName"` → `"First Name"`, `"email"` → `"Email"`.
 * Used by shells to render labeled field-error summaries.
 */
export function formatFieldKey(key: string): string {
  return key
    .replace(/([A-Z])/g, " $1")
    .replace(/^./, (c) => c.toUpperCase())
    .trim();
}

/**
 * Returns a human-readable description of which operation failed, keyed by
 * the `PendingPhase` value on `snapshot.error.phase`. Used by shells to render
 * the error panel message.
 */
export function errorPhaseMessage(phase: PendingPhase): string {
  switch (phase) {
    case "entering":
      return "Failed to load this step.";
    case "validating":
      return "The check could not be completed.";
    case "leaving":
      return "Failed to save your progress.";
    case "completing":
      return "Your submission could not be sent.";
    default:
      return "An unexpected error occurred.";
  }
}

/**
 * A navigation's working copy: the committed path and stack, cloned when the
 * navigation begins. Hooks run against it; the commit swaps it in.
 */
interface Draft {
  /** The engine's generation when the draft was opened; a later one means it is abandoned. */
  gen: number;
  active: ActivePath;
  stack: ActivePath[];
  /** Draft path → the committed path it was cloned from. */
  origin: Map<ActivePath, ActivePath>;
  /** Draft path → its committed data when the draft was opened, to tell what was edited since. */
  opened: Map<ActivePath, PathData>;
  /** Draft path → the data keys a hook patched, merged over committed data at commit. */
  patched: Map<ActivePath, Set<string>>;
}

/** How a navigation's draft ended, and so what its commit announces. */
type Outcome =
  | { kind: "commit"; cause?: StateChangeCause }
  | { kind: "blocked"; reason: string | null }
  | { kind: "resumed"; fromSubPathId: string }
  | {
      kind: "completed";
      pathId: string;
      data: PathData;
      behaviour: NonNullable<PathDefinition["completionBehaviour"]>;
    }
  | { kind: "cancelled" };

/** Thrown to unwind a navigation that outlived a start() / restart(). Never escapes the engine. */
const STALE = Symbol("stale navigation");

export class PathEngine<TData extends PathData = PathData> {
  private activePath: ActivePath | null = null;
  private readonly pathStack: ActivePath[] = [];
  // Kept over the untyped event so that PathEngine<Typed> is assignable to
  // PathEngine (a Set of typed listeners would make the class invariant in
  // TData). Listeners only ever receive this engine's own events.
  private readonly listeners = new Set<(event: PathEvent) => void>();
  private _status: PathStatus = "idle";
  /** Step IDs on which next() or goToStep({ validateOnLeave }) has been called. Per-step and persistent — does not reset on navigation, only on start()/restart(). */
  /** True after validate() has been called. Global — does not reset on step navigation. Resets on start/restart. */
  private _hasValidated = false;
  /** Blocking message from canMoveNext returning { allowed: false, reason }. Cleared on step entry. */
  private _blockingError: string | null = null;
  /** The path and initial data from the most recent top-level start() call. Used by restart(). */
  private _rootPath: PathDefinition<TData> | null = null;
  private _rootInitialData: Partial<TData> = {};
  /** Structured error from the most recent failed navigation. Null when no error is active. */
  private _error: { message: string; action: PendingAction; phase: PendingPhase; retryCount: number } | null =
    null;
  /** Re-issues the failed navigation from the start. Null when no error is pending. */
  private _failed: (() => Promise<void>) | null = null;
  /**
   * True while a navigation is running, from its first await to its commit or
   * failure. This is the busy guard: a navigation started while it is set is
   * dropped. Distinct from `_pending`, which is what the snapshot shows.
   */
  private _busy = false;
  /** What `snapshot.pending` shows. Set and emitted together, one phase at a time. */
  private _pending: PendingNavigation | null = null;
  /** Events emitted while another was being delivered, waiting their turn. See `emit`. */
  private readonly _undelivered: PathEvent<TData>[] = [];
  private _delivering = false;
  /** Callers of `settled()` waiting for the navigation in flight to finish. */
  private _settledWaiters: Array<() => void> = [];
  /**
   * Counts how many times `retry()` has been called for the current error sequence.
   * Reset to 0 by `next()` (fresh navigation). Incremented by `retry()`.
   */
  private _retryCount = 0;
  private _hasPersistence = false;
  private _hasWarnedAsyncShouldSkip = false;
  /**
   * Bumped every time `start()` / `restart()` tear the engine down. Every
   * async navigation captures it on entry and re-checks it after each await;
   * a mismatch means the path it was operating on is gone, so it returns
   * without touching the engine. This is what makes `start()` and `restart()`
   * safe to call while a hook is in flight — the old continuation would
   * otherwise resume against `this.activePath`, which now belongs to the new
   * path, re-entering its step and emitting events it never asked for.
   */
  private _generation = 0;
  /**
   * Guards / fieldErrors functions that returned a promise when a snapshot
   * evaluated them. snapshot() has to call a function once to discover that
   * it is async; after that it must not call it again — an async
   * canMovePrevious or fieldErrors that hits an API would otherwise fire on
   * every setData (keystroke) via stateChanged → snapshot(). Navigation still
   * awaits these normally.
   */
  private readonly _knownAsyncFns = new WeakSet<(...args: never[]) => unknown>();
  /**
   * Guards / fieldErrors functions a snapshot is evaluating right now. One may
   * itself read `snapshot()`, which must not call it again.
   */
  private readonly _evaluating = new Set<(...args: never[]) => unknown>();

  constructor(options?: PathEngineOptions<TData>) {
    if (options?.observers) {
      for (const observer of options.observers) {
        // Wrap so observer receives the engine instance as the second argument
        this.listeners.add((event) => observer(event as PathEvent<TData>, this));
      }
    }
    if (options?.hasPersistence) {
      this._hasPersistence = true;
    }
  }

  /**
   * Restores a PathEngine from previously exported state.
   *
   * **Important:** You must provide the same path definitions that were
   * active when the state was exported. The path IDs in `state` are used
   * to match against the provided definitions.
   *
   * @param state           The serialized state from `exportState()`.
   * @param pathDefinitions A map of path ID → definition. Must include the
   *                        active path and any paths in the stack.
   * @returns A new PathEngine instance with the restored state.
   * @throws If `state` references a path ID not present in `pathDefinitions`,
   *         or if the state format is invalid.
   */
  public static fromState<TData extends PathData = PathData>(
    state: SerializedPathState,
    pathDefinitions: Record<string, PathDefinition>,
    options?: PathEngineOptions<TData>
  ): PathEngine<TData> {
    if (state.version !== 1) {
      throw new Error(`Unsupported SerializedPathState version: ${state.version}`);
    }

    const engine = new PathEngine<TData>(options);

    // Serialized state may be hand-edited, truncated, or written by a different
    // version of the path definition. Keep every restored index inside the
    // definition it points at so snapshot() never dereferences a missing step.
    const clampIndex = (definition: PathDefinition, index: unknown): number => {
      const last = definition.steps.length - 1;
      const n = typeof index === "number" && Number.isInteger(index) ? index : 0;
      return Math.min(Math.max(n, 0), Math.max(last, 0));
    };

    // Restore the path stack (sub-paths)
    const stack = Array.isArray(state.pathStack) ? state.pathStack : [];
    for (const stackItem of stack) {
      const definition = pathDefinitions[stackItem.pathId];
      if (!definition) {
        throw new Error(
          `Cannot restore state: path definition "${stackItem.pathId}" not found. ` +
            `Provide all path definitions that were active when state was exported.`
        );
      }
      engine.pathStack.push({
        runId: newRunId(),
        definition,
        currentStepIndex: clampIndex(definition, stackItem.currentStepIndex),
        data: { ...stackItem.data },
        visitedStepIds: new Set(stackItem.visitedStepIds),
        attemptedNextSteps: new Set(stackItem.attemptedStepIds ?? []),
        resolvedSkips: new Set(stackItem.skippedStepIds ?? []),
        subPathMeta: stackItem.subPathMeta ? { ...stackItem.subPathMeta } : undefined,
        stepEntryData: stackItem.stepEntryData ? { ...stackItem.stepEntryData } : { ...stackItem.data },
        stepEnteredAt: stackItem.stepEnteredAt ?? Date.now(),
      });
    }

    // Restore the active path
    const activeDefinition = pathDefinitions[state.pathId];
    if (!activeDefinition) {
      throw new Error(`Cannot restore state: active path definition "${state.pathId}" not found.`);
    }

    engine.activePath = {
      runId: newRunId(),
      definition: activeDefinition,
      currentStepIndex: clampIndex(activeDefinition, state.currentStepIndex),
      data: { ...state.data },
      visitedStepIds: new Set(state.visitedStepIds),
      attemptedNextSteps: new Set(state.attemptedStepIds ?? []),
      resolvedSkips: new Set(state.skippedStepIds ?? []),
      // Active path's subPathMeta is not serialized (it's transient metadata
      // from the parent when this path was started). On restore, it's undefined.
      subPathMeta: undefined,
      stepEntryData: state.stepEntryData ? { ...state.stepEntryData } : { ...state.data },
      stepEnteredAt: state.stepEnteredAt ?? Date.now(),
    };

    // exportState() writes committed state only, so a navigation in flight is
    // never exported. "error" restores as idle: the failed navigation that
    // retry() would re-issue is not serialized, so there is nothing to retry.
    engine._status = state._status === "completed" ? "completed" : "idle";
    engine._hasValidated = state.hasValidated === true;
    engine._blockingError = typeof state.blockingError === "string" ? state.blockingError : null;

    // restart() needs the root definition and its initial data, exactly as
    // start() records them. The root is the bottom of the stack when sub-paths
    // are active, otherwise the active path itself.
    // The stored definitions are untyped; the caller's type argument says
    // what the root path's data really is.
    engine._rootPath = (engine.pathStack[0]?.definition ?? activeDefinition) as PathDefinition<TData>;
    engine._rootInitialData = (state.initialData ? { ...state.initialData } : {}) as Partial<TData>;

    // Re-derive the selected inner step for any StepChoice slots (not serialized —
    // always recomputed from current data on restore).
    for (const stackItem of engine.pathStack) {
      engine.cacheResolvedChoiceStep(stackItem);
    }
    engine.cacheResolvedChoiceStep(engine.activePath);

    return engine;
  }

  /**
   * Calls `listener` with every event, in the order they happened. A listener
   * may act on the engine: the events that causes are delivered once every
   * listener has had the current one, so they arrive after the call that
   * caused them has returned, not during it.
   *
   * @returns A function that unsubscribes.
   */
  public subscribe(listener: (event: PathEvent<TData>) => void): () => void {
    const untyped = listener as unknown as (event: PathEvent) => void;
    this.listeners.add(untyped);
    return () => this.listeners.delete(untyped);
  }

  // ---------------------------------------------------------------------------
  // Public API
  // ---------------------------------------------------------------------------

  /**
   * Starts a top-level path. If a path is already active (or completed) it is
   * torn down first — the whole sub-path stack included — without firing any
   * lifecycle hooks on the old path. Calling `start()` twice therefore leaves a
   * single top-level path, which is what a re-run effect or a Strict Mode
   * double-invoke expects. To nest a path, use `startSubPath()`.
   *
   * Safe to call while a hook or guard of the old path is still running: the
   * old navigation is abandoned when it resumes and never touches the new path.
   */
  public start(path: PathDefinition<TData>, initialData: Partial<TData> = {}): Promise<void> {
    this.assertPathHasSteps(path);
    this._rootPath = path;
    this._rootInitialData = initialData;
    if (!this.teardownForStart()) return Promise.resolve();
    return this._startRoot(path, initialData);
  }

  /**
   * Tears down any active path (and the entire sub-path stack) without firing
   * lifecycle hooks or emitting `cancelled`, then immediately restarts the same
   * path with the same initial data that was passed to the original `start()` call.
   *
   * Safe to call at any time — whether a path is running, already completed,
   * or has never been started. Use this to implement a "Start over" button or
   * to retry a path after completion without remounting the host component.
   *
   * @throws If `restart()` is called before `start()` has ever been called.
   */
  public restart(): Promise<void> {
    if (!this._rootPath) {
      throw new Error("Cannot restart: engine has not been started. Call start() first.");
    }
    const path = this._rootPath;
    const initialData = { ...this._rootInitialData };
    if (!this.teardownForStart()) return Promise.resolve();
    return this._startRoot(path, initialData);
  }

  /**
   * Clears every piece of transient state so a fresh top-level path can
   * start, without firing lifecycle hooks or emitting `cancelled`. Shared by
   * `start()` and `restart()`. A navigation still in flight sees the
   * generation change and drops its draft.
   *
   * A path that is already active stays committed, and on screen, until the
   * new path's first step is found: that can take an async `shouldSkip`, and
   * dropping the old path first would leave a window in which `snapshot()`
   * returns `null` with no event to say so. Instead the start is announced at
   * once as pending, over the old path, as any other navigation is. The new
   * path replaces it in `_startRoot`.
   *
   * Returns false when a subscriber answered that announcement with a
   * `start()` or `restart()` of its own. That call came later, so it wins, and
   * the caller must not go on to start its path.
   */
  private teardownForStart(): boolean {
    const gen = ++this._generation;
    this._status = "idle";
    this._busy = false;
    this._pending = null;
    this._blockingError = null;
    this._hasValidated = false;
    this._error = null;
    this._failed = null;
    this._retryCount = 0;
    if (this.activePath) {
      this._busy = true;
      this._pending = { action: "start", phase: "entering" };
      this.emitStateChanged("start");
    }
    return !this.isStale(gen);
  }

  /**
   * Starts a sub-path on top of the currently active path. Throws if no path
   * is running. The parent step stays on screen, with `snapshot.pending` set,
   * until the sub-path's first step has been entered.
   *
   * @param path        The sub-path definition to start.
   * @param initialData Data to seed the sub-path with.
   * @param meta        Optional correlation object returned unchanged to the
   *                    parent step's `onSubPathComplete` / `onSubPathCancel`
   *                    hooks. Use to identify which collection item triggered
   *                    the sub-path without embedding that information in the
   *                    sub-path's own data.
   */
  public startSubPath(
    path: PathDefinition,
    initialData: PathData = {},
    meta?: Record<string, unknown>
  ): Promise<void> {
    if (this._status === "completed") return Promise.resolve();
    this.requireActivePath();
    if (this._status === "error") return Promise.resolve();
    return this._navigate("startSubPath", "entering", "start", (d) =>
      this.startSubPathOp(d, path, initialData, meta)
    );
  }

  public next(): Promise<void> {
    const active = this.requireActivePath();
    if (this._busy || this._status === "completed") return Promise.resolve();
    // Record that the user has attempted to advance — used by shells and step
    // templates to gate error display ("punish late, reward early"). It records
    // the attempt, not its result, so it is committed whatever happens next.
    active.attemptedNextSteps.add(this.getCurrentItem(active).id);
    return this._navigate("next", "validating", "next", (d, phase) => this.nextOp(d, phase));
  }

  public previous(): Promise<void> {
    const active = this.requireActivePath();
    // Back on the first step of a top-level path is a documented no-op: it
    // emits nothing and changes nothing, so a pending "Try again" survives it.
    if (this.isTopLevelFirstStep(active)) return Promise.resolve();
    return this._navigate("previous", "validating", "previous", (d, phase) => this.previousOp(d, phase));
  }

  /**
   * True when `previous()` has nowhere to go: the first step of a path with no
   * parent on the stack. A sub-path on its first step is not included — that
   * cancels back into its parent.
   */
  private isTopLevelFirstStep(active: ActivePath): boolean {
    return active.currentStepIndex === 0 && this.pathStack.length === 0;
  }

  /** True when `start()` / `restart()` has torn the engine down since `gen` was captured. */
  private isStale(gen: number): boolean {
    return gen !== this._generation;
  }

  /**
   * Unwinds a navigation that `start()` / `restart()` has superseded. Called at
   * the top of everything that runs a hook, rather than after each await: a
   * superseding call can land between a check inside one function and its
   * caller resuming, so the check has to be next to the hook it protects.
   */
  private assertLive(d: Draft): void {
    if (this.isStale(d.gen)) throw STALE;
  }

  /**
   * The user acted again after a failure, so the failure no longer stands:
   * clear the error, and the pending retry with it. Called only once an action
   * is certain to act (a navigation emitting its first phase, a top-level
   * cancel), never before a check that might make it a no-op: a call that
   * emits nothing must change nothing, or the shell's "Try again" stays on
   * screen with nothing behind it. A fresh action also restarts the retry
   * count; `retry()` keeps it, having just incremented it.
   */
  private clearFailure(fresh: boolean): void {
    if (fresh) this._retryCount = 0;
    this._error = null;
    this._failed = null;
    if (this._status === "error") this._status = "idle";
  }

  /**
   * Re-issues the navigation that caused the most recent `snapshot.error`,
   * from the start: a failed navigation committed nothing, so its guard and
   * hooks run again. Increments `snapshot.error.retryCount` so shells can
   * escalate from "Try again" to "Come back later" after repeated failures.
   *
   * No-op if there is no pending error or if a navigation is in progress.
   */
  public retry(): Promise<void> {
    if (!this._failed || this._status !== "error" || this._busy) return Promise.resolve();
    this._retryCount++;
    return this._failed();
  }

  /**
   * Resolves with the snapshot once no navigation is in flight
   * (`snapshot.pending === null`). Resolves immediately when the engine is
   * already settled. Useful in tests, on the server, and for persistence that
   * must not capture a half-finished navigation.
   */
  public settled(): Promise<PathSnapshot<TData> | null> {
    if (!this._busy) return Promise.resolve(this.snapshot());
    return new Promise((resolve) => this._settledWaiters.push(() => resolve(this.snapshot())));
  }

  private flushSettled(): void {
    if (this._busy) return;
    for (const waiter of this._settledWaiters.splice(0)) waiter();
  }

  /**
   * Pauses the path with intent to return. Preserves all state and data.
   *
   * - Clears any active error state, and emits `stateChanged` with cause
   *   `"suspend"` so observers see the cleared snapshot
   * - Emits a `suspended` event that the application can listen for to dismiss
   *   the wizard UI (close a modal, navigate away, etc.)
   * - The engine remains in its current state — call `start()` / `restoreOrStart()`
   *   to resume when the user returns
   *
   * Use in the "Come back later" escalation path when `snapshot.error.retryCount`
   * has crossed `retryThreshold`. The `suspended` event signals the app to dismiss
   * the UI; Pathwrite's persistence layer handles saving progress automatically via
   * the configured store and observer strategy.
   *
   * Only a settled engine can be suspended: no-op while a navigation is in
   * flight or after the path has `completed`. Suspending mid-navigation would
   * let the navigation commit onto a supposedly suspended engine; suspending a
   * completed path would let a later `next()` run `onComplete` again.
   */
  public suspend(): Promise<void> {
    if (this._busy || this._status === "completed") return Promise.resolve();
    const active = this.activePath;
    const pathId = active?.definition.id ?? "";
    const data = active ? { ...active.data } : {};
    this._error = null;
    this._failed = null;
    this._status = "idle";
    // Clearing the error changes the snapshot, so announce it like any other
    // change before signalling the app to dismiss the UI. `suspended` carries
    // no snapshot, and an adapter that refreshed only on stateChanged kept
    // showing the error.
    const suspended = { type: "suspended" as const, pathId, data };
    if (active) this.emit(this.stateChanged("suspend"), suspended);
    else this.emit(suspended);
    return Promise.resolve();
  }

  /** Cancel is synchronous for top-level paths (no hooks). Sub-path cancellation
   *  is a navigation when an `onSubPathCancel` hook is present: the sub-path
   *  stays on screen until the hook succeeds. Returns a Promise for API
   *  consistency. */
  public async cancel(): Promise<void> {
    const active = this.requireActivePath();
    if (this._busy || this._status === "completed") return;

    if (this.pathStack.length > 0) {
      return this._navigate("cancel", "leaving", "cancel", (d) => this.cancelSubPathOp(d));
    }
    return this.cancelTopLevel(active);
  }

  /** Top-level cancel: no draft, nothing to revert — the path is removed. */
  private async cancelTopLevel(active: ActivePath): Promise<void> {
    const cancelledPathId = active.definition.id;
    const cancelledData = { ...active.data };
    this.clearFailure(true);
    this.activePath = null;
    this.emit({ type: "cancelled", pathId: cancelledPathId, data: cancelledData });
    if (active.definition.onCancel) {
      await active.definition.onCancel(cancelledData);
    }
  }

  public setData<K extends keyof TData & string>(key: K, value: TData[K]): Promise<void> {
    if (this._status === "completed") return Promise.resolve();
    const active = this.requireActivePath();
    PathEngine.setOwn(active.data, key, value);
    this.emitStateChanged("setData");
    return Promise.resolve();
  }

  /**
   * Resets the current step's data to what it was when the step was entered.
   * Useful for "Clear" or "Reset" buttons that undo changes within a step.
   * Emits a `stateChanged` event with cause `"resetStep"`.
   * Throws if no path is active.
   */
  public resetStep(): Promise<void> {
    if (this._status === "completed") return Promise.resolve();
    const active = this.requireActivePath();
    // Restore data from the snapshot taken when this step was entered
    active.data = { ...active.stepEntryData };
    this.emitStateChanged("resetStep");
    return Promise.resolve();
  }

  /**
   * Jumps directly to the step with the given ID. Does not check guards or shouldSkip.
   *
   * Pass `{ validateOnLeave: true }` to mark the **departing** step as attempted
   * before navigating. This causes `hasAttemptedNext` to be `true` when the user
   * returns to that step, surfacing any inline field errors — ideal for tab-mode
   * navigation where Next is never clicked.
   *
   * Jumping to the step the path is already on does not navigate: no `onLeave`
   * / `onEnter`, and the step's entry data (for `resetStep()`) is kept. With
   * `validateOnLeave` the step is still marked as attempted, so a tab shell can
   * surface its errors when the user re-selects the active tab.
   */
  public goToStep(stepId: string, options?: { validateOnLeave?: boolean }): Promise<void> {
    const active = this.requireActivePath();
    const targetIndex = active.definition.steps.findIndex((s) => s.id === stepId);
    if (targetIndex === -1) {
      throw new Error(`Step "${stepId}" not found in path "${active.definition.id}".`);
    }
    if (targetIndex === active.currentStepIndex) {
      return this._stayOnCurrentStep(active, options, "goToStep");
    }
    if (this._busy || this._status === "completed") return Promise.resolve();
    if (options?.validateOnLeave) active.attemptedNextSteps.add(this.getCurrentItem(active).id);
    return this._navigate("goToStep", "leaving", "goToStep", (d, phase) =>
      this.goToOp(d, phase, targetIndex, false)
    );
  }

  /**
   * `goToStep` / `goToStepChecked` targeting the current step. Nothing moves,
   * but `validateOnLeave` still marks the step attempted (and emits so shells
   * re-render). Only acts on a settled engine, like every other navigation.
   */
  private _stayOnCurrentStep(
    active: ActivePath,
    options: { validateOnLeave?: boolean } | undefined,
    cause: StateChangeCause
  ): Promise<void> {
    if (options?.validateOnLeave && !this._busy && this._status !== "completed") {
      active.attemptedNextSteps.add(this.getCurrentItem(active).id);
      this.emitStateChanged(cause);
    }
    return Promise.resolve();
  }

  /**
   * Jumps directly to the step with the given ID, but first checks the
   * direction-appropriate guard on the current step:
   * - Going forward  → checks `canMoveNext`
   * - Going backward → checks `canMovePrevious`
   *
   * If the guard blocks, navigation does not occur and `stateChanged` is still
   * emitted (so the UI can react). `shouldSkip` is not evaluated.
   * Throws if the target step ID does not exist. Targeting the current step
   * behaves exactly like `goToStep` does: no guard, no hooks, `validateOnLeave`
   * still marks the step attempted.
   */
  public goToStepChecked(stepId: string, options?: { validateOnLeave?: boolean }): Promise<void> {
    const active = this.requireActivePath();
    const targetIndex = active.definition.steps.findIndex((s) => s.id === stepId);
    if (targetIndex === -1) {
      return Promise.reject(new Error(`Step "${stepId}" not found in path "${active.definition.id}".`));
    }
    if (targetIndex === active.currentStepIndex) {
      return this._stayOnCurrentStep(active, options, "goToStepChecked");
    }
    if (this._busy || this._status === "completed") return Promise.resolve();
    if (options?.validateOnLeave) active.attemptedNextSteps.add(this.getCurrentItem(active).id);
    return this._navigate("goToStepChecked", "validating", "goToStepChecked", (d, phase) =>
      this.goToOp(d, phase, targetIndex, true)
    );
  }

  /**
   * Marks the engine as validation-attempted without navigating. Sets the
   * `hasValidated` flag on the snapshot so all step components can show their
   * inline errors simultaneously.
   *
   * Intended for use with `PathRemote` — an outer shell calls this on an
   * inner tabbed shell when the outer Next is clicked, so every inner tab
   * reveals its errors at once rather than requiring the user to visit each one.
   */
  public validate(): void {
    // Settled engines only. "error" counts: an outer shell whose Next just
    // failed still needs to reveal the inner tabs' errors, and marking the
    // engine validated does not touch the pending retry.
    if (this._busy || this._status === "completed" || !this.activePath) return;
    this._hasValidated = true;
    this.emitStateChanged("validate");
  }

  public snapshot(): PathSnapshot<TData> | null {
    if (this.activePath === null) {
      return null;
    }

    const active = this.activePath;
    const item = this.getCurrentItem(active);
    const effectiveStep = this.getEffectiveStep(active);
    const { steps } = active.definition;

    // Filter out steps confirmed as skipped during navigation. Steps not yet
    // evaluated (e.g. on first render) are included optimistically.
    const visibleSteps = steps.filter((s) => !active.resolvedSkips.has(s.id));
    const stepCount = visibleSteps.length;
    const visibleIndex = visibleSteps.findIndex((s) => s.id === item.id);
    // Fall back to raw index if not found (should not happen in normal use)
    const effectiveStepIndex = visibleIndex >= 0 ? visibleIndex : active.currentStepIndex;

    // Build rootProgress from the bottom of the stack (the top-level path)
    let rootProgress: RootProgress | undefined;
    if (this.pathStack.length > 0) {
      const root = this.pathStack[0];
      const rootVisibleSteps = root.definition.steps.filter((s) => !root.resolvedSkips.has(s.id));
      const rootStepCount = rootVisibleSteps.length;
      const rootVisibleIndex = rootVisibleSteps.findIndex(
        (s) => s.id === root.definition.steps[root.currentStepIndex]?.id
      );
      const rootEffectiveIndex = rootVisibleIndex >= 0 ? rootVisibleIndex : root.currentStepIndex;
      rootProgress = {
        pathId: root.definition.id,
        stepIndex: rootEffectiveIndex,
        stepCount: rootStepCount,
        progress: rootStepCount <= 1 ? 1 : rootEffectiveIndex / (rootStepCount - 1),
        steps: rootVisibleSteps.map((s, i) => ({
          id: s.id,
          title: s.title,
          meta: s.meta,
          status:
            i < rootEffectiveIndex
              ? ("completed" as const)
              : i === rootEffectiveIndex
                ? ("current" as const)
                : ("upcoming" as const),
        })),
      };
    }

    const isCompleted = this._status === "completed";

    return {
      pathId: active.definition.id,
      runId: active.runId,
      confirmCancel: active.definition.confirmCancel,
      stepId: item.id,
      stepTitle: effectiveStep.title ?? item.title,
      stepMeta: effectiveStep.meta ?? item.meta,
      formId: isStepChoice(item) ? effectiveStep.id : undefined,
      stepIndex: effectiveStepIndex,
      stepCount,
      progress: isCompleted ? 1 : stepCount <= 1 ? 1 : effectiveStepIndex / (stepCount - 1),
      steps: visibleSteps.map((s, i) => ({
        id: s.id,
        title: s.title,
        meta: s.meta,
        status:
          isCompleted || i < effectiveStepIndex
            ? ("completed" as const)
            : i === effectiveStepIndex
              ? ("current" as const)
              : ("upcoming" as const),
      })),
      isFirstStep: isCompleted ? false : effectiveStepIndex === 0,
      isLastStep: isCompleted ? true : effectiveStepIndex === stepCount - 1 && this.pathStack.length === 0,
      nestingLevel: this.pathStack.length,
      rootProgress,
      status: this._status,
      pending: this._pending,
      error: this._error,
      hasPersistence: this._hasPersistence,
      hasValidated: this._hasValidated,
      hasAttemptedNext: active.attemptedNextSteps.has(item.id),
      blockingError: this._blockingError,
      canMovePrevious: isCompleted ? false : this.evaluateGuardSync(effectiveStep.canMovePrevious, active),
      fieldErrors: isCompleted ? {} : this.evaluateFieldMessagesSync(effectiveStep.fieldErrors, active),
      fieldWarnings: isCompleted ? {} : this.evaluateFieldMessagesSync(effectiveStep.fieldWarnings, active),
      isDirty: isCompleted ? false : this.computeIsDirty(active),
      stepEnteredAt: active.stepEnteredAt,
      data: { ...active.data } as TData,
    };
  }

  /**
   * Exports the current engine state as a plain JSON-serializable object.
   * Use with storage adapters (e.g. `@daltonr/pathwrite-store`) to
   * persist and restore wizard progress.
   *
   * Returns `null` if no path is active.
   *
   * **Important:** This only exports the _state_ (data, step position, etc.),
   * not the path definition. When restoring, you must provide the same
   * `PathDefinition` to `fromState()`.
   */
  public exportState(): SerializedPathState | null {
    if (this.activePath === null) {
      return null;
    }

    const active = this.activePath;

    return {
      version: 1,
      pathId: active.definition.id,
      currentStepIndex: active.currentStepIndex,
      data: { ...active.data },
      visitedStepIds: Array.from(active.visitedStepIds),
      attemptedStepIds: Array.from(active.attemptedNextSteps),
      skippedStepIds: Array.from(active.resolvedSkips),
      stepEntryData: { ...active.stepEntryData },
      stepEnteredAt: active.stepEnteredAt,
      pathStack: this.pathStack.map((p) => ({
        pathId: p.definition.id,
        currentStepIndex: p.currentStepIndex,
        data: { ...p.data },
        visitedStepIds: Array.from(p.visitedStepIds),
        attemptedStepIds: Array.from(p.attemptedNextSteps),
        skippedStepIds: Array.from(p.resolvedSkips),
        subPathMeta: p.subPathMeta ? { ...p.subPathMeta } : undefined,
        stepEntryData: { ...p.stepEntryData },
        stepEnteredAt: p.stepEnteredAt,
      })),
      _status: this._status,
      initialData: { ...this._rootInitialData },
      hasValidated: this._hasValidated,
      blockingError: this._blockingError,
    };
  }

  // ---------------------------------------------------------------------------
  // Navigation: draft, commit, revert
  //
  // Every navigation runs as a transaction. It clones the committed path (and
  // the stack under it) into a draft, runs its guard and hooks against the
  // draft, and then either commits the draft in one step or drops it. Nothing
  // a navigation does is visible until it commits: `snapshot()`, every event
  // and `exportState()` read committed state only, and describe the
  // navigation in flight through `snapshot.pending`.
  // ---------------------------------------------------------------------------

  /**
   * The root path has no earlier committed state to keep on screen, so its
   * position commits as soon as `shouldSkip` has found the first step, and its
   * first `onEnter` runs as a navigation on top of it. A failure leaves that
   * step with the error, and `retry()` re-runs the entry.
   *
   * A `shouldSkip` that fails is recorded the same way, over the step it was
   * asked about, and `retry()` looks for the first step again.
   */
  private async _startRoot(path: PathDefinition, initialData: PathData): Promise<void> {
    this._busy = true;
    const gen = this._generation;
    const active = PathEngine.newActivePath(path, initialData);
    /** The new path replaces whatever was on screen, and the stack under it. */
    const install = () => {
      this.activePath = active;
      this.pathStack.length = 0;
    };
    try {
      await this.skipSteps(active, 1);
    } catch (err) {
      if (this.isStale(gen)) return;
      install();
      const retry = () =>
        this._navigate("start", "entering", "start", (d, phase) => this.findFirstStepOp(d, phase), false);
      this._fail(err, "start", "entering", retry, "start");
      return;
    }
    if (this.isStale(gen)) return;

    const allSkipped = active.currentStepIndex >= path.steps.length;
    if (allSkipped) active.currentStepIndex = this.lastVisibleIndex(active);
    install();
    this._busy = false;

    if (allSkipped) return this._navigate("start", "completing", "start", (d) => this.completeOp(d));
    return this._navigate("start", "entering", "start", async (d) => {
      await this.enterStep(d, d.active);
      return { kind: "commit" };
    });
  }

  /** Retries a start that failed before its first step was found: every `shouldSkip` is asked again. */
  private async findFirstStepOp(d: Draft, phase: (p: PendingPhase) => void): Promise<Outcome> {
    const a = d.active;
    a.currentStepIndex = 0;
    a.resolvedSkips.clear();
    await this.skipSteps(a, 1);
    if (a.currentStepIndex >= a.definition.steps.length) {
      phase("completing");
      return this.completeOp(d);
    }
    await this.enterStep(d, a);
    return { kind: "commit" };
  }

  /**
   * Runs one navigation as a transaction. `op` works on the draft and reports
   * how it ended; `phase` publishes the stage it has reached. The first phase
   * is emitted before `op` starts, so every await inside a navigation happens
   * with its `pending` already visible.
   *
   * A failure drops the draft and records a retry that re-issues the whole
   * navigation, guard and hooks included.
   *
   * `cause` labels every event it emits: each phase, a failure, and the
   * commit. A retry re-issues the same navigation, so it carries the same
   * cause: a retried `next()` says "next" throughout, which is what
   * observers such as `matchesStrategy("onNext")` pick moves by.
   * `snapshot.error.retryCount` is what says a retry is under way.
   */
  private async _navigate(
    action: PendingAction,
    firstPhase: PendingPhase,
    cause: StateChangeCause,
    op: (draft: Draft, phase: (p: PendingPhase) => void) => Promise<Outcome>,
    fresh = true
  ): Promise<void> {
    if (this._busy || this._status === "completed" || !this.activePath) return;
    // It will act now: its first phase is emitted below, synchronously, so the
    // cleared failure is never observable without an event.
    this.clearFailure(fresh);
    this._busy = true;
    const gen = this._generation;
    const draft = this.openDraft();
    let current = firstPhase;
    const phase = (p: PendingPhase) => {
      // A navigation that outlived a start()/restart() must not emit into the
      // new path. Throwing unwinds `op`; the catch below sees the generation.
      if (this.isStale(gen)) throw STALE;
      current = p;
      this._pending = { action, phase: p };
      this.emitStateChanged(cause);
      // A subscriber may have called start()/restart() in answer to that event.
      if (this.isStale(gen)) throw STALE;
    };
    const retry = () => this._navigate(action, firstPhase, cause, op, false);

    let outcome: Outcome;
    try {
      phase(firstPhase);
      outcome = await op(draft, phase);
    } catch (err) {
      if (this.isStale(gen)) return;
      this._fail(err, action, current, retry, cause);
      return;
    }
    if (this.isStale(gen)) return;
    await this.commit(draft, outcome, cause);
  }

  /** Clones the committed path and the stack under it. Hooks run against the clone. */
  private openDraft(): Draft {
    const origin = new Map<ActivePath, ActivePath>();
    const opened = new Map<ActivePath, PathData>();
    const clone = (p: ActivePath): ActivePath => {
      const c: ActivePath = {
        ...p,
        data: { ...p.data },
        visitedStepIds: new Set(p.visitedStepIds),
        resolvedSkips: new Set(p.resolvedSkips),
        attemptedNextSteps: new Set(p.attemptedNextSteps),
        stepEntryData: { ...p.stepEntryData },
        subPathMeta: p.subPathMeta ? { ...p.subPathMeta } : undefined,
      };
      origin.set(c, p);
      opened.set(c, { ...p.data });
      return c;
    };
    return {
      gen: this._generation,
      active: clone(this.requireActivePath()),
      stack: this.pathStack.map(clone),
      origin,
      opened,
      patched: new Map(),
    };
  }

  /**
   * Makes a draft the committed state and announces it. Data is merged rather
   * than replaced: a `setData` made while the navigation was in flight went to
   * committed data and is kept, and a key a hook patched wins over it.
   *
   * The exception is a top-level completion, which commits the data
   * `onComplete` was given: a completed path must not show a value that was
   * never submitted.
   */
  private async commit(draft: Draft, outcome: Outcome, cause: StateChangeCause): Promise<void> {
    this._busy = false;
    this._pending = null;

    if (outcome.kind === "blocked") {
      this._blockingError = outcome.reason;
      this.emitStateChanged(cause);
      this.flushSettled();
      return;
    }
    if (outcome.kind === "cancelled") {
      // previous() found every earlier step of a top-level path skipped.
      try {
        await this.cancelTopLevel(this.requireActivePath());
      } finally {
        // The path is gone whether or not onCancel succeeded.
        this.flushSettled();
      }
      return;
    }

    for (const p of [draft.active, ...draft.stack]) {
      const from = draft.origin.get(p);
      if (!from) continue; // a path this navigation created keeps its own data
      if (outcome.kind === "completed") continue; // keeps what onComplete was given
      const patched = draft.patched.get(p) ?? new Set<string>();
      // A new step's entry data was copied from the draft. Bring in what was
      // edited since, so resetStep() on it does not undo what the user typed
      // while it was loading.
      if (p.currentStepIndex !== from.currentStepIndex) {
        PathEngine.carryEdits(draft.opened.get(p)!, from.data, p.stepEntryData, patched);
      }
      const data = { ...from.data };
      for (const key of patched) PathEngine.setOwn(data, key, p.data[key]);
      p.data = data;
    }
    this.activePath = draft.active;
    this.pathStack.splice(0, this.pathStack.length, ...draft.stack);
    // Why the step refused to advance no longer applies once the user is
    // somewhere else, or the same step has been re-entered.
    this._blockingError = null;

    switch (outcome.kind) {
      case "commit":
        this.emitStateChanged(outcome.cause ?? cause);
        break;
      case "resumed":
        this.emit({
          type: "resumed",
          resumedPathId: draft.active.definition.id,
          fromSubPathId: outcome.fromSubPathId,
          snapshot: this.snapshot()!,
        });
        break;
      case "completed":
        if (outcome.behaviour === "dismiss") {
          this.activePath = null;
          this.pathStack.length = 0;
          this.emit({ type: "completed", pathId: outcome.pathId, data: outcome.data });
        } else if (outcome.behaviour === "reset") {
          this.emit({ type: "completed", pathId: outcome.pathId, data: outcome.data });
          await this.restart();
        } else {
          // "stayOnFinal" (default) — keep the path, surface via completed status
          this._status = "completed";
          this.emit(this.stateChanged("complete"), {
            type: "completed",
            pathId: outcome.pathId,
            data: outcome.data,
          });
        }
        break;
    }
    this.flushSettled();
  }

  /** Applies to `target` every difference between `before` and `after`, except in keys a hook patched. */
  private static carryEdits(
    before: PathData,
    after: PathData,
    target: PathData,
    patched: ReadonlySet<string>
  ): void {
    const [had, has] = [new Set(Object.keys(before)), new Set(Object.keys(after))];
    for (const key of has) {
      if (patched.has(key)) continue;
      if (had.has(key) && Object.is(before[key], after[key])) continue;
      PathEngine.setOwn(target, key, after[key]);
    }
    // resetStep() can also remove a key that was added since the step was entered.
    for (const key of had) {
      if (!has.has(key) && !patched.has(key)) delete target[key];
    }
  }

  /** Drops the draft: committed state is untouched apart from the error. */
  private _fail(
    err: unknown,
    action: PendingAction,
    phase: PendingPhase,
    retry: () => Promise<void>,
    cause: StateChangeCause
  ): void {
    this._busy = false;
    this._pending = null;
    this._error = { message: PathEngine.errorMessage(err), action, phase, retryCount: this._retryCount };
    this._failed = retry;
    this._status = "error";
    this.emitStateChanged(cause);
    this.flushSettled();
  }

  private async nextOp(d: Draft, phase: (p: PendingPhase) => void): Promise<Outcome> {
    const a = d.active;
    const step = this.getEffectiveStep(a);
    const guard = await this.canMoveNext(a, step);
    if (!guard.allowed) return { kind: "blocked", reason: guard.reason };

    phase("leaving");
    await this.leaveStep(d, a, step);
    a.currentStepIndex += 1;
    phase("entering");
    await this.skipSteps(a, 1);
    if (a.currentStepIndex >= a.definition.steps.length) {
      phase("completing");
      return this.completeOp(d);
    }
    await this.enterStep(d, a);
    return { kind: "commit" };
  }

  private async previousOp(d: Draft, phase: (p: PendingPhase) => void): Promise<Outcome> {
    const a = d.active;
    const step = this.getEffectiveStep(a);
    const guard = await this.canMovePrevious(a, step);
    if (!guard.allowed) return { kind: "blocked", reason: guard.reason };

    phase("leaving");
    await this.leaveStep(d, a, step);
    a.currentStepIndex -= 1;
    phase("entering");
    await this.skipSteps(a, -1);
    if (a.currentStepIndex < 0) {
      // Back off a sub-path's first step returns to its parent. A top-level
      // path only gets here when every earlier step was skipped.
      if (d.stack.length === 0) return { kind: "cancelled" };
      phase("leaving");
      return this.cancelSubPathOp(d);
    }
    await this.enterStep(d, a);
    return { kind: "commit" };
  }

  private async goToOp(
    d: Draft,
    phase: (p: PendingPhase) => void,
    targetIndex: number,
    checked: boolean
  ): Promise<Outcome> {
    const a = d.active;
    const step = this.getEffectiveStep(a);
    if (checked) {
      const guard =
        targetIndex > a.currentStepIndex
          ? await this.canMoveNext(a, step)
          : await this.canMovePrevious(a, step);
      if (!guard.allowed) return { kind: "blocked", reason: guard.reason };
      phase("leaving");
    }
    await this.leaveStep(d, a, step);
    this.jumpTo(a, targetIndex);
    phase("entering");
    await this.enterStep(d, a);
    return { kind: "commit" };
  }

  private async startSubPathOp(
    d: Draft,
    path: PathDefinition,
    initialData: PathData,
    meta?: Record<string, unknown>
  ): Promise<Outcome> {
    const parent = d.active;
    parent.subPathMeta = meta;
    d.stack.push(parent);
    const sub = PathEngine.newActivePath(path, initialData);
    d.active = sub;
    await this.skipSteps(sub, 1);
    if (sub.currentStepIndex >= path.steps.length) return this.completeOp(d);
    await this.enterStep(d, sub);
    return { kind: "commit" };
  }

  /**
   * The active path ran past its last step. A sub-path hands its data to the
   * parent step's `onSubPathComplete` and the parent resumes; a top-level path
   * runs `onComplete`.
   */
  private async completeOp(d: Draft): Promise<Outcome> {
    this.assertLive(d);
    const finished = d.active;
    const finishedPathId = finished.definition.id;
    const finishedData = { ...finished.data };

    if (d.stack.length > 0) {
      const parent = d.stack[d.stack.length - 1];
      const parentStep = this.getEffectiveStep(parent);
      let patch: Partial<PathData> | void | null | undefined;
      if (parentStep.onSubPathComplete) {
        const ctx = PathEngine.makeCtx(parent, this.getCurrentItem(parent).id);
        patch = await parentStep.onSubPathComplete(finishedPathId, finishedData, ctx, parent.subPathMeta);
      }
      d.stack.pop();
      d.active = parent;
      this.applyPatch(d, parent, patch);
      return { kind: "resumed", fromSubPathId: finishedPathId };
    }

    // Point at the last step the user saw, not past the end, so the completed
    // snapshot (and any error) renders a real step.
    finished.currentStepIndex = this.lastVisibleIndex(finished);
    if (finished.definition.onComplete) {
      await finished.definition.onComplete(finishedData);
    }
    return {
      kind: "completed",
      pathId: finishedPathId,
      data: finishedData,
      behaviour: finished.definition.completionBehaviour ?? "stayOnFinal",
    };
  }

  /** Pops a sub-path back into its parent, running the parent step's `onSubPathCancel`. */
  private async cancelSubPathOp(d: Draft): Promise<Outcome> {
    this.assertLive(d);
    const cancelled = d.active;
    const parent = d.stack.pop()!;
    d.active = parent;
    const parentStep = this.getEffectiveStep(parent);
    if (parentStep.onSubPathCancel) {
      const ctx = PathEngine.makeCtx(parent, this.getCurrentItem(parent).id);
      const patch = await parentStep.onSubPathCancel(
        cancelled.definition.id,
        { ...cancelled.data },
        ctx,
        parent.subPathMeta
      );
      this.applyPatch(d, parent, patch);
    }
    return { kind: "commit", cause: "cancel" };
  }

  private static errorMessage(err: unknown): string {
    return err instanceof Error ? err.message : String(err);
  }

  private requireActivePath(): ActivePath {
    if (this.activePath === null) {
      throw new Error("No active path.");
    }
    return this.activePath;
  }

  private assertPathHasSteps(path: PathDefinition): void {
    if (!path.steps || path.steps.length === 0) {
      throw new Error(`Path "${path.id}" must have at least one step.`);
    }
  }

  /**
   * Announces events to every subscriber, in the order they were emitted.
   *
   * A subscriber may act on the engine, which emits again. Those events wait
   * until every subscriber has had the current one; delivering them at once
   * would give later subscribers the newer event first, and leave them holding
   * the older snapshot. Events that belong together are passed together, so
   * nothing a subscriber does can come between them.
   */
  private emit(...events: PathEvent<TData>[]): void {
    this._undelivered.push(...events);
    if (this._delivering) return; // the call already delivering will get to them
    this._delivering = true;
    try {
      for (let next = this._undelivered.shift(); next; next = this._undelivered.shift()) this.deliver(next);
    } finally {
      this._delivering = false;
    }
  }

  private deliver(event: PathEvent<TData>): void {
    for (const listener of this.listeners) {
      // A subscriber that throws must not abort the emit loop or unwind into
      // the navigation that emitted the event — that would leave the engine
      // stuck in a busy status with every later call silently dropped.
      try {
        listener(event);
      } catch (err) {
        console.error(`[pathwrite] A subscriber threw while handling "${event.type}":`, err);
      }
    }
  }

  /**
   * Moves `active` straight to `targetIndex` for `goToStep` / `goToStepChecked`.
   * Neither method evaluates `shouldSkip`, so a target that an earlier
   * navigation resolved as skipped is being deliberately overridden: take it
   * out of `resolvedSkips`, otherwise `snapshot()` would report the step as
   * current while leaving it out of `steps` / `stepCount` and pointing
   * `stepIndex` at a different step.
   */
  private jumpTo(active: ActivePath, targetIndex: number): void {
    active.currentStepIndex = targetIndex;
    active.resolvedSkips.delete(active.definition.steps[targetIndex].id);
  }

  /**
   * Index of the last step that is not in `resolvedSkips`. Used when a path
   * completes so the completed / error snapshot points at a step the user
   * actually saw rather than a trailing skipped one. Falls back to the last
   * defined step if every step was skipped.
   */
  private lastVisibleIndex(active: ActivePath): number {
    const { steps } = active.definition;
    for (let i = steps.length - 1; i >= 0; i--) {
      if (!active.resolvedSkips.has(steps[i].id)) return i;
    }
    return steps.length - 1;
  }

  private emitStateChanged(cause: StateChangeCause): void {
    this.emit(this.stateChanged(cause));
  }

  private stateChanged(cause: StateChangeCause): PathEvent<TData> {
    return { type: "stateChanged", cause, snapshot: this.snapshot()! };
  }

  /** Returns the raw item at the current index — either a PathStep or a StepChoice. */
  private getCurrentItem(active: ActivePath): PathStep | StepChoice {
    return active.definition.steps[active.currentStepIndex];
  }

  /**
   * Calls `StepChoice.select` and caches the chosen inner step in
   * `active.resolvedChoiceStep`. Clears the cache when the current item is a
   * plain `PathStep`. Throws if `select` returns an id not present in `steps`.
   */
  private cacheResolvedChoiceStep(active: ActivePath): void {
    const item = this.getCurrentItem(active);
    if (!isStepChoice(item)) {
      active.resolvedChoiceStep = undefined;
      return;
    }
    const ctx = PathEngine.makeCtx(active, item.id);
    let selectedId: string;
    try {
      selectedId = item.select(ctx);
    } catch (err) {
      throw new Error(`[pathwrite] StepChoice "${item.id}".select() threw an error: ${err}`, { cause: err });
    }
    const found = item.steps.find((s) => s.id === selectedId);
    if (!found) {
      throw new Error(
        `[pathwrite] StepChoice "${item.id}".select() returned "${selectedId}" ` +
          `but no step with that id exists in its steps array.`
      );
    }
    active.resolvedChoiceStep = found;
  }

  /**
   * Returns the effective `PathStep` for the current position. When the
   * current item is a `StepChoice`, returns the cached resolved inner step.
   * When it is a plain `PathStep`, returns it directly.
   */
  private getEffectiveStep(active: ActivePath): PathStep {
    if (active.resolvedChoiceStep) return active.resolvedChoiceStep;
    const item = this.getCurrentItem(active);
    if (isStepChoice(item)) {
      // resolvedChoiceStep should always be set after enterCurrentStep; this
      // branch is a defensive fallback (e.g. during fromState restore, or after
      // a failed entry left the choice unresolved).
      //
      // It must not throw. `snapshot()` reaches this, and `select` is ordinary
      // user code driven by user data: one that throws or returns an unknown id
      // would otherwise make every later `snapshot()` throw too, including the
      // one the error handler itself takes, which left the engine wedged in
      // `entering` and took the host application's render down with it.
      //
      // Navigation still resolves strictly: `enterCurrentStep` calls
      // `cacheResolvedChoiceStep` directly, so a bad `select` surfaces there as
      // a normal, retryable error with a real message.
      try {
        this.cacheResolvedChoiceStep(active);
        if (active.resolvedChoiceStep) return active.resolvedChoiceStep;
      } catch {
        /* fall through to a renderable placeholder */
      }
      return item.steps[0] ?? { id: item.id };
    }
    return item;
  }

  /** Applies a hook's patch to a draft path and records the keys it set, for the commit's merge. */
  private applyPatch(d: Draft, target: ActivePath, patch: Partial<PathData> | void | null | undefined): void {
    if (!patch || typeof patch !== "object") return;
    let keys = d.patched.get(target);
    if (!keys) d.patched.set(target, (keys = new Set()));
    for (const key of Object.keys(patch)) {
      PathEngine.setOwn(target.data, key, (patch as Record<string, unknown>)[key]);
      keys.add(key);
    }
  }

  /**
   * Stores `value` under `key` as an own, enumerable property — whatever the
   * key. Plain assignment (and `Object.assign`) go through [[Set]], so a key
   * of `"__proto__"` re-parents the data object instead of storing a value:
   * the value silently vanishes from every snapshot and export, and `in`
   * checks on the data start seeing the injected object's members. Data keys
   * come from user input (form field names, parsed JSON), so this must not
   * depend on the key being well-behaved.
   */
  private static setOwn(target: PathData, key: string, value: unknown): void {
    Object.defineProperty(target, key, { value, enumerable: true, writable: true, configurable: true });
  }

  private async skipSteps(active: ActivePath, direction: 1 | -1): Promise<void> {
    const gen = this._generation;

    while (active.currentStepIndex >= 0 && active.currentStepIndex < active.definition.steps.length) {
      const item = active.definition.steps[active.currentStepIndex];
      if (!item.shouldSkip) {
        // This step has no shouldSkip — it is definitely visible. Remove it from
        // the cache in case a previous navigation had marked it as skipped.
        active.resolvedSkips.delete(item.id);
        break;
      }
      const ctx = PathEngine.makeCtx(active, item.id);
      const rawResult = item.shouldSkip(ctx);
      if (rawResult && typeof (rawResult as Promise<boolean>).then === "function") {
        if (!this._hasWarnedAsyncShouldSkip) {
          this._hasWarnedAsyncShouldSkip = true;
          console.warn(
            `[pathwrite] Step "${item.id}" has an async shouldSkip. ` +
              `snapshot().stepCount and progress may be approximate until after the first navigation.`
          );
        }
      }
      const skip = await rawResult;
      if (this.isStale(gen)) return;
      if (!skip) {
        // This step resolved as NOT skipped — remove from cache in case it was
        // previously skipped (data changed since last navigation).
        active.resolvedSkips.delete(item.id);
        break;
      }
      active.resolvedSkips.add(item.id);
      active.currentStepIndex += direction;
    }
  }

  /** Enters the step `active` points at, in the draft: entry data, timestamp, choice, visit, `onEnter`. */
  private async enterStep(d: Draft, active: ActivePath): Promise<void> {
    this.assertLive(d);
    // Saved for resetStep(): the data as it was when this step was entered.
    active.stepEntryData = { ...active.data };
    active.stepEnteredAt = Date.now();
    const item = this.getCurrentItem(active);
    // Resolve the inner step when this slot is a StepChoice. Strict here, so a
    // bad `select` fails the navigation with a real, retryable message.
    this.cacheResolvedChoiceStep(active);
    const step = this.getEffectiveStep(active);
    const isFirstEntry = !active.visitedStepIds.has(item.id);
    // Mark as visited before calling onEnter so re-entrant calls see the
    // correct isFirstEntry value.
    active.visitedStepIds.add(item.id);
    if (!step.onEnter) return;
    const patch = await step.onEnter(PathEngine.makeCtx(active, item.id, isFirstEntry));
    this.applyPatch(d, active, patch);
  }

  private async leaveStep(d: Draft, active: ActivePath, step: PathStep): Promise<void> {
    this.assertLive(d);
    if (!step.onLeave) return;
    const patch = await step.onLeave(PathEngine.makeCtx(active, this.getCurrentItem(active).id));
    this.applyPatch(d, active, patch);
  }

  private static newActivePath(path: PathDefinition, initialData: PathData): ActivePath {
    return {
      runId: newRunId(),
      definition: path,
      currentStepIndex: 0,
      data: { ...initialData },
      visitedStepIds: new Set(),
      attemptedNextSteps: new Set(),
      resolvedSkips: new Set(),
      subPathMeta: undefined,
      stepEntryData: { ...initialData },
      stepEnteredAt: 0,
    };
  }

  private async canMoveNext(
    active: ActivePath,
    step: PathStep
  ): Promise<{ allowed: boolean; reason: string | null }> {
    if (step.canMoveNext) {
      const ctx = PathEngine.makeCtx(active, this.getCurrentItem(active).id);
      const result = await step.canMoveNext(ctx);
      return PathEngine.normaliseGuardResult(result);
    }
    if (step.fieldErrors) {
      const allowed = Object.keys(this.evaluateFieldMessagesSync(step.fieldErrors, active)).length === 0;
      return { allowed, reason: null };
    }
    return { allowed: true, reason: null };
  }

  private async canMovePrevious(
    active: ActivePath,
    step: PathStep
  ): Promise<{ allowed: boolean; reason: string | null }> {
    if (!step.canMovePrevious) return { allowed: true, reason: null };
    const ctx = PathEngine.makeCtx(active, this.getCurrentItem(active).id);
    const result = await step.canMovePrevious(ctx);
    return PathEngine.normaliseGuardResult(result);
  }

  private static normaliseGuardResult(result: GuardResult): { allowed: boolean; reason: string | null } {
    if (typeof result === "boolean") return { allowed: result, reason: null };
    return { allowed: result.allowed, reason: result.allowed ? null : (result.reason ?? null) };
  }

  /**
   * Evaluates a guard function synchronously for inclusion in the snapshot.
   * If the guard is absent, returns `true`.
   * If the guard returns a `Promise`, returns `true` (optimistic default).
   *
   * **Note:** Guards are evaluated on every snapshot, including the very first one
   * emitted at the start of a path — _before_ `onEnter` has run on that step.
   * This means `data` will still reflect the `initialData` passed to `start()`.
   * Write guards defensively (e.g. `(data.name ?? "").trim().length > 0`) so they
   * do not throw when optional fields are absent on first entry.
   *
   * If a guard throws, the error is caught, a `console.warn` is emitted, and the
   * safe default (`true`) is returned so the UI remains operable.
   */
  /**
   * Builds the context handed to every step hook, guard, selector and
   * validator: a shallow copy of the path data (so a hook cannot replace a
   * top-level key of engine state through it; nested objects are shared, see
   * PathStepContext in docs/reference/core-api.md) and whether this is the first visit to `stepId`, unless the
   * caller has already recorded the visit and passes `isFirstEntry` itself.
   */
  private static makeCtx(
    active: ActivePath,
    stepId: string,
    isFirstEntry: boolean = !active.visitedStepIds.has(stepId)
  ): PathStepContext {
    return { pathId: active.definition.id, stepId, data: { ...active.data }, isFirstEntry };
  }

  /**
   * Evaluates `canMovePrevious` synchronously for `snapshot.canMovePrevious`,
   * which the shells disable Back on. An async one cannot be awaited here, so
   * it reports `true` and warns once.
   */
  private evaluateGuardSync(
    guard: ((ctx: PathStepContext) => GuardResult | Promise<GuardResult>) | undefined,
    active: ActivePath
  ): boolean {
    if (!guard) return true;
    // Already known to be async: don't call it again, return the optimistic default.
    if (this._knownAsyncFns.has(guard)) return true;
    // Called from inside this very guard: its answer is not known yet.
    if (this._evaluating.has(guard)) return true;
    const item = this.getCurrentItem(active);
    const ctx = PathEngine.makeCtx(active, item.id);
    this._evaluating.add(guard);
    try {
      const result = guard(ctx);
      if (result === true) return true;
      if (result && typeof (result as Promise<unknown>).then === "function") {
        // Async guard detected - remember it so snapshots stop calling it,
        // suppress the unhandled rejection, return the optimistic default
        this._knownAsyncFns.add(guard);
        (result as Promise<unknown>).catch(() => {});
        console.warn(
          `[pathwrite] Async guard detected on step "${item.id}" (canMovePrevious). ` +
            `A snapshot cannot await it, so snapshot.canMovePrevious reports true and the shell's ` +
            `Back button stays enabled. The guard is still enforced when the user navigates.`
        );
        return true;
      }
      // `false` or an { allowed, reason? } object returned synchronously
      return PathEngine.normaliseGuardResult(result as GuardResult).allowed;
    } catch (err) {
      console.warn(
        `[pathwrite] Guard on step "${item.id}" threw an error during snapshot evaluation. ` +
          `Returning true (allow navigation) as a safe default. ` +
          `Note: guards are evaluated before onEnter runs on first entry — ` +
          `ensure guards handle missing/undefined data gracefully.`,
        err
      );
      return true;
    } finally {
      this._evaluating.delete(guard);
    }
  }

  /**
   * Evaluates a fieldErrors function synchronously for inclusion in the snapshot.
   * If the hook is absent, returns `{}`.
   * If the hook returns a `Promise`, returns `{}` (async hooks are not supported in snapshots).
   * `undefined` values are stripped from the result — only fields with a defined message are included.
   *
   * **Note:** Like guards, `fieldErrors` is evaluated before `onEnter` runs on first
   * entry. Write it defensively so it does not throw when fields are absent.
   */
  private evaluateFieldMessagesSync(
    fn: ((ctx: PathStepContext) => FieldErrors) | undefined,
    active: ActivePath
  ): Record<string, string> {
    if (!fn) return {};
    // Already known to be async: don't call it again, return the safe default.
    if (this._knownAsyncFns.has(fn)) return {};
    // Called from inside this very function: its answer is not known yet.
    if (this._evaluating.has(fn)) return {};
    const item = this.getCurrentItem(active);
    const ctx = PathEngine.makeCtx(active, item.id);
    this._evaluating.add(fn);
    try {
      const result = fn(ctx);
      if (
        result &&
        typeof result === "object" &&
        typeof (result as unknown as { then?: unknown }).then !== "function"
      ) {
        const filtered: Record<string, string> = {};
        for (const [key, val] of Object.entries(result)) {
          if (val !== undefined && val !== null && val !== "") {
            filtered[key] = val;
          }
        }
        return filtered;
      }
      if (result && typeof (result as unknown as { then?: unknown }).then === "function") {
        this._knownAsyncFns.add(fn);
        (result as unknown as Promise<unknown>).catch(() => {});
        console.warn(
          `[pathwrite] Async fieldErrors detected on step "${item.id}". ` +
            `fieldErrors must be synchronous. Returning {} as default. ` +
            `Use synchronous validation or move async checks to canMoveNext.`
        );
      }
      return {};
    } catch (err) {
      console.warn(
        `[pathwrite] fieldErrors on step "${item.id}" threw an error during snapshot evaluation. ` +
          `Returning {} as a safe default. ` +
          `Note: fieldErrors is evaluated before onEnter runs on first entry — ` +
          `ensure it handles missing/undefined data gracefully.`,
        err
      );
      return {};
    } finally {
      this._evaluating.delete(fn);
    }
  }

  /**
   * Compares the current step data to the snapshot taken when the step was entered.
   * Returns `true` if any data value has changed.
   *
   * Performs a shallow comparison — only top-level keys are checked. Nested objects
   * are compared by reference, not by deep equality.
   */
  private computeIsDirty(active: ActivePath): boolean {
    const current = active.data;
    const entry = active.stepEntryData;

    // Get all unique keys from both objects
    const allKeys = new Set([...Object.keys(current), ...Object.keys(entry)]);

    for (const key of allKeys) {
      if (current[key] !== entry[key]) {
        return true;
      }
    }

    return false;
  }
}

// ---------------------------------------------------------------------------
// Services utilities
//
// Wraps plain async service functions with declarative caching, in-flight
// deduplication, configurable retry, and prefetch.
// ---------------------------------------------------------------------------

/** Synchronous key-value store (e.g. localStorage, sessionStorage). */
export interface SyncServiceStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

/** Asynchronous key-value store (e.g. React Native AsyncStorage). */
export interface AsyncServiceStorage {
  getItem(key: string): Promise<string | null>;
  setItem(key: string, value: string): Promise<void>;
  removeItem(key: string): Promise<void>;
}

/** Union accepted by defineServices — sync or async storage. */
export type ServiceCacheStorage = SyncServiceStorage | AsyncServiceStorage;

export type CachePolicy = "auto" | "none";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyFn = (...args: any[]) => Promise<any>;

export interface ServiceMethodConfig<F extends AnyFn> {
  fn: F;
  cache: CachePolicy;
  retry?: number;
}

type ServiceConfig<T extends Record<string, AnyFn>> = {
  [K in keyof T]: ServiceMethodConfig<T[K]>;
};

export interface DefineServicesOptions {
  storage?: ServiceCacheStorage;
  keyPrefix?: string;
}

/**
 * Thrown when all retry attempts for a service method have been exhausted.
 */
export class ServiceUnavailableError extends Error {
  constructor(
    public readonly method: string,
    public readonly attempts: number,
    public readonly cause: unknown
  ) {
    super(`Service method "${method}" failed after ${attempts} attempt(s).`);
    this.name = "ServiceUnavailableError";
  }
}

export type PrefetchManifest<T extends Record<string, AnyFn>> = {
  [K in keyof T]?: Parameters<T[K]>[] | undefined;
};

export type DefinedServices<T extends Record<string, AnyFn>> = T & {
  prefetch(manifest?: PrefetchManifest<T>): Promise<void>;
};

function _svcStorageGet(storage: ServiceCacheStorage, key: string): Promise<string | null> {
  const result = storage.getItem(key);
  if (result instanceof Promise) return result;
  return Promise.resolve(result);
}

function _svcStorageSet(storage: ServiceCacheStorage, key: string, value: string): Promise<void> {
  const result = storage.setItem(key, value);
  if (result instanceof Promise) return result;
  return Promise.resolve();
}

function _svcSerializeArgs(args: unknown[]): string {
  try {
    return JSON.stringify(args);
  } catch {
    return args.map(String).join(",");
  }
}

async function _svcWithRetry<T>(fn: () => Promise<T>, maxRetries: number, methodName: string): Promise<T> {
  let lastErr: unknown;
  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    try {
      return await fn();
    } catch (err) {
      lastErr = err;
      if (attempt < maxRetries) {
        await new Promise((r) => setTimeout(r, 200 * Math.pow(2, attempt)));
      }
    }
  }
  throw new ServiceUnavailableError(methodName, maxRetries + 1, lastErr);
}

/**
 * Wraps a set of async service methods with caching, deduplication, and retry.
 *
 * @example
 * ```ts
 * const services = defineServices(
 *   {
 *     getRoles:   { fn: api.getRoles,   cache: 'auto' },
 *     getUser:    { fn: api.getUser,    cache: 'auto', retry: 2 },
 *     submitForm: { fn: api.submitForm, cache: 'none' },
 *   },
 *   { storage: localStorage, keyPrefix: 'myapp:svc:' }
 * );
 *
 * await services.prefetch();
 * const roles = await services.getRoles();
 * ```
 */
export function defineServices<T extends Record<string, AnyFn>>(
  config: ServiceConfig<T>,
  options: DefineServicesOptions = {}
): DefinedServices<T> {
  const { storage, keyPrefix = "pw-svc:" } = options;
  const memCache = new Map<string, unknown>();
  const inFlight = new Map<string, Promise<unknown>>();

  if ("prefetch" in config) {
    throw new Error(
      'defineServices: "prefetch" is reserved for the prefetch() helper on the returned object; rename the method.'
    );
  }

  // Pre-hydrate the no-argument cache entries. A synchronous storage fills the
  // memory cache before the first call; an asynchronous one fills it when its
  // reads resolve (and a failing read is ignored, never an unhandled rejection).
  if (storage) {
    const hydrate = (key: string, raw: string | null): void => {
      if (raw === null) return;
      try {
        memCache.set(key, JSON.parse(raw));
      } catch {
        /* corrupt entry — ignore */
      }
    };
    for (const [methodName, methodConfig] of Object.entries(config)) {
      if (methodConfig.cache !== "auto") continue;
      const baseKey = `${keyPrefix}${methodName}`;
      try {
        const result = storage.getItem(baseKey);
        if (result instanceof Promise) {
          result
            .then((raw) => hydrate(baseKey, raw))
            .catch(() => {
              /* storage unavailable */
            });
        } else {
          hydrate(baseKey, result);
        }
      } catch {
        /* storage unavailable */
      }
    }
  }

  function cacheKey(methodName: string, args: unknown[]): string {
    return args.length === 0
      ? `${keyPrefix}${methodName}`
      : `${keyPrefix}${methodName}:${_svcSerializeArgs(args)}`;
  }

  async function callMethod(
    methodName: string,
    methodConfig: ServiceMethodConfig<AnyFn>,
    args: unknown[]
  ): Promise<unknown> {
    if (methodConfig.cache === "none") {
      return _svcWithRetry(() => methodConfig.fn(...args), methodConfig.retry ?? 0, methodName);
    }

    const key = cacheKey(methodName, args);
    if (memCache.has(key)) return memCache.get(key);

    if (storage) {
      let existing: string | null = null;
      try {
        existing = await _svcStorageGet(storage, key);
      } catch {
        /* cache storage unavailable — treat as a miss */
      }
      if (existing !== null) {
        try {
          const parsed = JSON.parse(existing);
          memCache.set(key, parsed);
          return parsed;
        } catch {
          /* corrupt — fall through */
        }
      }
    }

    if (inFlight.has(key)) return inFlight.get(key);

    const promise = _svcWithRetry(() => methodConfig.fn(...args), methodConfig.retry ?? 0, methodName)
      .then(async (value) => {
        memCache.set(key, value);
        inFlight.delete(key);
        // `undefined` has no JSON form (JSON.stringify returns undefined and a
        // web storage would coerce it to the string "undefined", which then
        // fails to parse on every load). Keep it in memory only.
        if (storage && value !== undefined) {
          try {
            await _svcStorageSet(storage, key, JSON.stringify(value));
          } catch {
            /* non-fatal */
          }
        }
        return value;
      })
      .catch((err) => {
        inFlight.delete(key);
        throw err;
      });

    inFlight.set(key, promise);
    return promise;
  }

  const wrapped: Record<string, AnyFn> = {};

  for (const [methodName, methodConfig] of Object.entries(config)) {
    wrapped[methodName] = (...args: unknown[]) =>
      callMethod(methodName, methodConfig as ServiceMethodConfig<AnyFn>, args);
  }

  wrapped.prefetch = async (manifest?: PrefetchManifest<T>): Promise<void> => {
    const tasks: Promise<unknown>[] = [];
    if (manifest) {
      for (const [methodName, argSets] of Object.entries(manifest) as [
        string,
        Parameters<AnyFn>[] | undefined,
      ][]) {
        const methodConfig = config[methodName];
        if (!methodConfig || methodConfig.cache === "none") continue;
        if (!argSets || argSets.length === 0) {
          tasks.push(callMethod(methodName, methodConfig, []));
        } else {
          for (const argSet of argSets) tasks.push(callMethod(methodName, methodConfig, argSet));
        }
      }
    } else {
      // Without a manifest, prefetch the cacheable methods that can be called
      // with no arguments. `fn.length` counts the parameters before the first
      // default or rest parameter, so `(opts = {}) => …` and `(...ids) => …`
      // qualify and `(id) => …` does not. Use a manifest to prefetch methods
      // that need arguments.
      for (const [methodName, methodConfig] of Object.entries(config)) {
        if (methodConfig.cache !== "auto" || methodConfig.fn.length > 0) continue;
        tasks.push(callMethod(methodName, methodConfig, []));
      }
    }
    await Promise.allSettled(tasks);
  };

  return wrapped as DefinedServices<T>;
}

// ---------------------------------------------------------------------------
// Confirming a cancel
// ---------------------------------------------------------------------------

/** Questions waiting for an answer, by engine and then by the run they are about. */
const openQuestions = new WeakMap<object, Map<number, Promise<void>>>();

/**
 * Cancels the active path, first asking its `confirmCancel` question if it has
 * one. The shells' own Cancel buttons use this; call it from a Cancel button
 * of your own to ask the same question.
 *
 * `confirm` shows the question and answers it. Only `true` cancels: any other
 * answer, or a `confirm` that throws, leaves the path alone.
 *
 * A "yes" is for the run that was asked about. If that run is not the active
 * one when the answer arrives, because it ended or a sub-path is open over it,
 * nothing is cancelled. Neither is it while a navigation is in flight, when
 * `cancel()` would be dropped too.
 *
 * Calling it again while a run's question is open does not ask twice.
 */
export function confirmThenCancel<TData extends PathData = PathData>(
  engine: PathEngine<TData>,
  confirm: (message: string, snapshot: PathSnapshot<TData>) => boolean | Promise<boolean>
): Promise<void> {
  const snapshot = engine.snapshot();
  if (!snapshot || snapshot.pending || snapshot.status === "completed") return Promise.resolve();
  const { runId, confirmCancel: message } = snapshot;
  if (message === undefined) return engine.cancel();

  const questions = openQuestions.get(engine) ?? new Map<number, Promise<void>>();
  openQuestions.set(engine, questions);
  const open = questions.get(runId);
  if (open) return open;

  const ask = async () => {
    let answer: unknown;
    try {
      answer = await confirm(message, snapshot);
    } catch (err) {
      console.error("[pathwrite] confirm failed, so the path was not cancelled:", err);
    }
    // Compared and cancelled without waiting in between, so it is this run.
    if (answer === true && engine.snapshot()?.runId === runId) await engine.cancel();
  };
  // Cleared here rather than in ask(): a confirm that throws at once finishes
  // ask() before the question is recorded, which would leave it open for good.
  const question = ask().finally(() => questions.delete(runId));
  questions.set(runId, question);
  return question;
}

/** A question a shell is showing in place of its footer. */
export interface CancelQuestion {
  message: string;
  /** The run it is about. */
  runId: number;
}

/** Holds the question a shell shows when the app supplies no `confirm`. See `createCancelPrompt()`. */
export interface CancelPrompt {
  /** Shows the question. Pass this to `confirmThenCancel()` as its `confirm`. */
  ask: (message: string, snapshot: { runId: number }) => Promise<boolean>;
  /** Answers the question and takes it down. Does nothing if none is showing. */
  answer: (yes: boolean) => void;
  /**
   * Takes the question down, unanswered, if it no longer applies to `snapshot`.
   * A shell calls this whenever its snapshot changes.
   */
  update: (snapshot: PathSnapshot | null) => void;
}

/** Whether `question` belongs in the footer's place for `snapshot`: its run is active, and has neither failed nor completed. */
export function cancelQuestionApplies(
  question: CancelQuestion | null,
  snapshot: PathSnapshot | null
): question is CancelQuestion {
  return question !== null && snapshot?.runId === question.runId && snapshot.status === "idle";
}

/**
 * The state behind the shells' "Discard? Keep / Discard" panel, kept here so
 * that all of them follow the same rules. A shell draws the question given to
 * `onChange`, calls `answer` from its two buttons, `update` when its snapshot
 * changes, and `answer(false)` when it unmounts: a question left open would
 * stop the next shell on the same engine from asking.
 */
export function createCancelPrompt(onChange: (question: CancelQuestion | null) => void): CancelPrompt {
  let showing: { question: CancelQuestion; resolve: (yes: boolean) => void } | null = null;
  const answer = (yes: boolean) => {
    if (!showing) return;
    const { resolve } = showing;
    showing = null;
    onChange(null);
    resolve(yes);
  };
  return {
    ask: (message, { runId }) => {
      answer(false);
      return new Promise((resolve) => {
        showing = { question: { message, runId }, resolve };
        onChange(showing.question);
      });
    },
    answer,
    update: (snapshot) => {
      if (showing && !cancelQuestionApplies(showing.question, snapshot)) answer(false);
    },
  };
}
