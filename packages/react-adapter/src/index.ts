"use client";

// Every export here needs client-only React: hooks, context, refs. Under the
// Next.js App Router components are Server Components by default, and importing
// any of this from one fails the build with an error naming React's internals
// rather than this package, which reads like the application's mistake.
//
// This does not stop anything rendering on a server. Client Components are
// still server-rendered to HTML and then hydrated, which is what the tests in
// test/ssr.test.ts exercise. The directive marks which side of the RSC boundary
// this module belongs to, not where it may run.
//
// Server-side code that wants the engine itself should import it from
// `@daltonr/pathwrite-core`, which is framework-free and has no boundary. The
// `PathEngine` re-export at the bottom of this file is a convenience for client
// code and is pulled into the client bundle along with everything else.

import {
  createContext,
  createElement,
  forwardRef,
  useCallback,
  useContext,
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import type { ChangeEvent, KeyboardEvent, PropsWithChildren, ReactElement, ReactNode, Ref } from "react";
import {
  PathData,
  PathDefinition,
  PathEngine,
  PathEvent,
  PathSnapshot,
  SerializedPathState,
  RestoreKeyValue,
  ProgressLayout,
  RootProgress,
  formatFieldKey,
  errorPhaseMessage,
  type CancelQuestion,
  cancelQuestionApplies,
  confirmThenCancel,
  createCancelPrompt,
} from "@daltonr/pathwrite-core";

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export interface UsePathOptions<TData extends PathData = PathData> {
  /**
   * An externally-managed `PathEngine` to subscribe to — for example, the engine
   * returned by `restoreOrStart()` from `@daltonr/pathwrite-store`.
   *
   * When provided:
   * - `usePath` will **not** create its own engine.
   * - The snapshot is seeded immediately from the engine's current state.
   * - The engine lifecycle (start / cleanup) is the **caller's responsibility**.
   * - `PathShell` will skip its own `autoStart` call.
   */
  engine?: PathEngine<TData>;
  /** Called for every engine event (stateChanged, completed, cancelled, resumed). The callback ref is kept current — changing it does **not** re-subscribe to the engine. */
  onEvent?: (event: PathEvent<TData>) => void;
}

export interface UsePathReturn<TData extends PathData = PathData> {
  /** Current path snapshot, or `null` when no path is active. Triggers a React re-render on change. */
  snapshot: PathSnapshot<TData> | null;
  /** Start (or restart) a path. When `TData` is specified, the definition and initial data are type-checked against it. */
  start: (path: PathDefinition<TData>, initialData?: Partial<TData>) => Promise<void>;
  /** Push a sub-path onto the stack. Requires an active path. A sub-path has its own data, so any definition is accepted. Pass an optional `meta` object for correlation — it is returned unchanged to the parent step's `onSubPathComplete` / `onSubPathCancel` hooks. */
  startSubPath: (
    path: PathDefinition,
    initialData?: PathData,
    meta?: Record<string, unknown>
  ) => Promise<void>;
  /** Advance one step. Completes the path on the last step. */
  next: () => Promise<void>;
  /** Go back one step. No-op when already on the first step of a top-level path. Pops back to the parent path when on the first step of a sub-path. */
  previous: () => Promise<void>;
  /** Cancel the active path (or sub-path). */
  cancel: () => Promise<void>;
  /** Jump directly to a step by ID. Calls onLeave / onEnter but bypasses guards and shouldSkip. Pass `{ validateOnLeave: true }` to mark the departing step as attempted before navigating, so inline errors are visible if the user returns to it. */
  goToStep: (stepId: string, options?: { validateOnLeave?: boolean }) => Promise<void>;
  /** Jump directly to a step by ID, checking the current step's canMoveNext (forward) or canMovePrevious (backward) guard first. Navigation is blocked if the guard returns false. */
  goToStepChecked: (stepId: string, options?: { validateOnLeave?: boolean }) => Promise<void>;
  /** Update a single data value; triggers a re-render via stateChanged. When `TData` is specified, `key` and `value` are type-checked against your data shape. */
  setData: <K extends string & keyof TData>(key: K, value: TData[K]) => Promise<void>;
  /** Reset the current step's data to what it was when the step was entered. Useful for "Clear" or "Reset" buttons. */
  resetStep: () => Promise<void>;
  /**
   * Tear down any active path (without firing hooks) and immediately restart
   * the root path with the `initialData` from the original `start()` call.
   * Takes no arguments; throws if the engine has never been started.
   * Use for "Start over" / retry flows without remounting the component.
   */
  restart: () => Promise<void>;
  /**
   * Re-issues the navigation that set `snapshot.error`, from the start (guards and hooks run again). Increments `snapshot.error.retryCount`
   * on repeated failure so shells can escalate from "Try again" to "Come back later".
   * No-op when there is no pending error.
   */
  retry: () => Promise<void>;
  /**
   * Pauses the path with intent to return. Emits a `suspended` event that the application
   * listens for to dismiss the wizard UI. All state and data are preserved.
   */
  suspend: () => Promise<void>;
  /** Trigger inline validation on all steps without navigating. Sets `snapshot.hasValidated`. */
  validate: () => void;
}

export type PathProviderProps = PropsWithChildren<{
  /**
   * The path to start when the provider mounts. Required unless `engine` is
   * given. Started once, in an effect, with `initialData`.
   */
  path?: PathDefinition;
  /** Initial data for `path`. Ignored when `engine` is given. */
  initialData?: PathData;
  /**
   * An externally managed engine — the one `usePath()` in the parent is bound
   * to, or the engine returned by `restoreOrStart()`. The provider subscribes
   * to it but never starts it; the owner does.
   */
  engine?: PathEngine;
  /**
   * Rendered instead of `children` while there is no active path: before
   * `start()` resolves, after `cancel()`, and after a `"dismiss"` completion.
   * Children therefore always see a non-null `snapshot` from `usePathContext()`.
   */
  fallback?: ReactNode;
  /** Forwarded to the internal usePath hook. */
  onEvent?: (event: PathEvent) => void;
  /**
   * Services object passed through context to all step components.
   * Step components access it via `usePathContext<TData, TServices>()`.
   * Typed as `unknown` here so `PathProvider` stays non-generic — provide a
   * typed services interface via the `TServices` type parameter on `usePathContext`.
   */
  services?: unknown;
}>;

// ---------------------------------------------------------------------------
// usePath hook
// ---------------------------------------------------------------------------

export function usePath<TData extends PathData = PathData>(
  options?: UsePathOptions<TData>
): UsePathReturn<TData> {
  // Use the provided engine, or one created once for this hook's lifetime.
  // `options.engine` is read on every render: an engine that arrives later
  // (e.g. from an async restoreOrStart()) or is swapped is adopted — the hook
  // re-subscribes and re-seeds its snapshot from the new engine.
  const ownEngineRef = useRef<PathEngine<TData> | null>(null);
  const engine = options?.engine ?? (ownEngineRef.current ??= new PathEngine<TData>());

  // Keep the onEvent callback current without changing the subscribe identity
  const onEventRef = useRef(options?.onEvent);
  onEventRef.current = options?.onEvent;

  // Seed immediately from existing engine state — essential when restoring a
  // persisted path (the engine is already started before usePath is called).
  // We track whether we've seeded to avoid calling engine.snapshot() on every
  // re-render (React evaluates useRef's argument each time).
  const seededForRef = useRef<PathEngine<TData> | null>(null);
  const snapshotRef = useRef<PathSnapshot<TData> | null>(null);
  if (seededForRef.current !== engine) {
    seededForRef.current = engine;
    try {
      snapshotRef.current = engine.snapshot();
    } catch {
      snapshotRef.current = null;
    }
  }

  const subscribe = useCallback(
    (callback: () => void) => {
      const unsubscribe = engine.subscribe((event) => {
        // Every event updates the snapshot: one that carries a snapshot (stateChanged,
        // resumed) is the engine's committed state, so it is used as is; for any
        // other event, now or added later, the engine is re-read. No event is ever
        // skipped. (Re-reading on every event would re-run the step's guards and
        // fieldErrors for nothing.)
        snapshotRef.current = "snapshot" in event ? event.snapshot : engine.snapshot();
        onEventRef.current?.(event);
        callback();
      });
      // React subscribes after the first render, and runs a child's effects
      // before this one: a step that calls setData() as it mounts has already
      // changed the engine, and that event was missed. So read it again. React
      // compares the value once it has subscribed, and re-renders if it differs.
      snapshotRef.current = engine.snapshot();
      return unsubscribe;
    },
    [engine]
  );

  const getSnapshot = useCallback(() => snapshotRef.current, []);

  // The third argument is the server snapshot: without it React throws
  // "Missing getServerSnapshot" under react-dom/server. The engine's current
  // snapshot is the right value on the server too (null until start(), which
  // only runs in a client effect).
  const snapshot = useSyncExternalStore(subscribe, getSnapshot, getSnapshot);

  // Stable action callbacks
  const start = useCallback(
    (path: PathDefinition<TData>, initialData: Partial<TData> = {}) => engine.start(path, initialData),
    [engine]
  );

  const startSubPath = useCallback(
    (path: PathDefinition, initialData: PathData = {}, meta?: Record<string, unknown>) =>
      engine.startSubPath(path, initialData, meta),
    [engine]
  );

  const next = useCallback(() => engine.next(), [engine]);
  const previous = useCallback(() => engine.previous(), [engine]);
  const cancel = useCallback(() => engine.cancel(), [engine]);

  const goToStep = useCallback(
    (stepId: string, options?: { validateOnLeave?: boolean }) => engine.goToStep(stepId, options),
    [engine]
  );

  const goToStepChecked = useCallback(
    (stepId: string, options?: { validateOnLeave?: boolean }) => engine.goToStepChecked(stepId, options),
    [engine]
  );

  const setData = useCallback(
    <K extends string & keyof TData>(key: K, value: TData[K]) => engine.setData(key, value),
    [engine]
  );

  const resetStep = useCallback(() => engine.resetStep(), [engine]);

  const restart = useCallback(() => engine.restart(), [engine]);

  const retry = useCallback(() => engine.retry(), [engine]);

  const suspend = useCallback(() => engine.suspend(), [engine]);

  const validate = useCallback(() => engine.validate(), [engine]);

  return {
    snapshot,
    start,
    startSubPath,
    next,
    previous,
    cancel,
    goToStep,
    goToStepChecked,
    setData,
    resetStep,
    restart,
    retry,
    suspend,
    validate,
  };
}

// ---------------------------------------------------------------------------
// Context + Provider
// ---------------------------------------------------------------------------

interface PathContextValue {
  path: UsePathReturn;
  services: unknown;
  /** The shell's `validateWhen` prop; false under `PathProvider`. */
  validateWhen: boolean;
}

/**
 * Whether step components should show `fieldErrors` and `blockingError` now:
 * once the user has attempted Next, after `validate()`, or while the shell's
 * `validateWhen` prop is true.
 */
function errorsShown(snapshot: PathSnapshot | null, validateWhen: boolean): boolean {
  return validateWhen || (!!snapshot && (snapshot.hasAttemptedNext || snapshot.hasValidated));
}

const PathContext = createContext<PathContextValue | null>(null);

/**
 * A headless `PathShell`: provides the path context to its children without
 * rendering any UI. Give it a `path` to start (or an `engine` the parent owns)
 * and it renders `children` only while a path is active, and `fallback`
 * otherwise — so, exactly as under `PathShell`, `usePathContext().snapshot` is
 * never null inside.
 *
 * ```tsx
 * <PathProvider path={signupPath} initialData={{ name: "" }} fallback={<Spinner />}>
 *   <SignupForm />
 * </PathProvider>
 * ```
 */
export function PathProvider({
  children,
  path: pathDef,
  initialData = {},
  engine: externalEngine,
  fallback = null,
  onEvent,
  services,
}: PathProviderProps): ReactElement {
  if (!pathDef && !externalEngine) {
    throw new Error("<PathProvider> needs a `path` to start or an `engine` to adopt.");
  }
  const path = usePath({ engine: externalEngine, onEvent });
  const startedRef = useRef(false);
  useEffect(() => {
    if (pathDef && !externalEngine && !startedRef.current) {
      startedRef.current = true;
      void path.start(pathDef, initialData);
    }
    // Mount-time start only, like PathShell.
  }, []);
  return createElement(
    PathContext.Provider,
    { value: { path, services: services ?? null, validateWhen: false } },
    path.snapshot ? children : fallback
  );
}

/**
 * Access the nearest `PathProvider`'s path instance and optional services object.
 * Throws if used outside of a `<PathProvider>` or `<PathShell>`.
 *
 * `showErrors` says whether to show `fieldErrors` now: true once the user has
 * attempted Next, after `validate()`, or while the shell's `validateWhen` prop
 * is true. Read it rather than `snapshot.hasAttemptedNext`, so a nested shell's
 * steps honour `validateWhen`.
 *
 * Both generics are type-level assertions, not runtime guarantees:
 * - `TData` narrows `snapshot.data`
 * - `TServices` types the `services` value — must match what was passed to `PathShell` or `PathProvider`
 *
 * @example
 * ```tsx
 * function OfficeStep() {
 *   const { snapshot, services } = usePathContext<HiringData, HiringServices>();
 *   // services is typed as HiringServices
 * }
 * ```
 */
export function usePathContext<TData extends PathData = PathData, TServices = unknown>(): Omit<
  UsePathReturn<TData>,
  "snapshot"
> & { snapshot: PathSnapshot<TData>; services: TServices; showErrors: boolean } {
  const ctx = useContext(PathContext);
  if (ctx === null) {
    throw new Error("usePathContext must be used within a <PathProvider>.");
  }
  // `snapshot` is non-null by construction: both providers of this context —
  // <PathShell> and <PathProvider> — render their children only while a path
  // is active (and a fallback / empty state otherwise).
  return {
    ...(ctx.path as unknown as Omit<UsePathReturn<TData>, "snapshot"> & {
      snapshot: PathSnapshot<TData>;
      services: TServices;
    }),
    services: ctx.services as TServices,
    showErrors: errorsShown(ctx.path.snapshot, ctx.validateWhen),
  };
}

// ---------------------------------------------------------------------------
// useField — input binding helper
// ---------------------------------------------------------------------------

/**
 * Binding helper for a single `<input>`, `<select>`, or `<textarea>` field.
 *
 * Returns `{ value, onChange, error, warning }` tied to `snapshot.data[field]`,
 * so you can spread it directly onto an element and co-locate validation feedback
 * with the field:
 *
 * ```tsx
 * function NameStep() {
 *   const name = useField<MyData, "name">("name");
 *   return (
 *     <div>
 *       <input type="text" {...name} />
 *       {name.error && <span className="pw-field-error">{name.error}</span>}
 *     </div>
 *   );
 * }
 * ```
 *
 * - `value` is always a `string` (falls back to `""` when the data key is unset).
 * - `onChange` calls `setData(field, e.target.value)`.
 * - `error` is the field's error message once errors are shown (see
 *   `usePathContext().showErrors`), otherwise `undefined`.
 * - `warning` is the field's warning message (shown immediately, no gate).
 *
 * For inputs that need a value transform (e.g. `.trim()`, `Number()`) keep
 * an explicit `onChange` handler — this helper is for the no-transform case.
 *
 * Must be called inside a `<PathShell>` or `<PathProvider>`.
 */
export function useField<TData extends PathData, K extends string & keyof TData>(
  field: K
): {
  value: string;
  onChange: (e: ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) => void;
  error: string | undefined;
  warning: string | undefined;
} {
  const { snapshot, setData, showErrors } = usePathContext<TData>();
  const onChange = useCallback(
    (e: ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) => {
      setData(field, e.target.value as TData[K]);
    },
    // field is a string literal at the call site and never changes; setData is stable
    [field, setData]
  );
  return {
    value: String(snapshot.data[field] ?? ""),
    onChange,
    error: showErrors ? snapshot.fieldErrors[field as string] : undefined,
    warning: snapshot.fieldWarnings[field as string],
  };
}

/**
 * Renders the field-level error or warning message for a named field.
 *
 * Error is shown once errors are shown (see `usePathContext().showErrors`).
 * Warning is shown immediately.
 *
 * ```tsx
 * <input type="text" {...name} />
 * <FieldError field="name" />
 * ```
 *
 * Renders nothing when there is no message to show.
 *
 * Must be called inside a `<PathShell>` or `<PathProvider>`.
 */
export function FieldError({ field, className }: { field: string; className?: string }): ReactElement | null {
  const { snapshot, showErrors } = usePathContext();
  const inlineCtx = useContext(InlineFieldsContext);

  // Register this field with the shell so it's excluded from the summary box.
  // Layout timing matters on the client (the summary must not flash the field
  // before the claim lands); on the server there is no layout phase and React
  // warns about useLayoutEffect, so fall back to a plain effect there.
  useIsomorphicLayoutEffect(() => {
    inlineCtx?.claim(field);
    return () => inlineCtx?.unclaim(field);
  }, [field, inlineCtx]);

  const error = showErrors ? snapshot.fieldErrors[field] : undefined;
  const warning = snapshot.fieldWarnings[field];
  if (error) return createElement("span", { className: cls("pw-field-error", className) }, error);
  if (warning) return createElement("span", { className: cls("pw-field-warning", className) }, warning);
  return null;
}

// ---------------------------------------------------------------------------
// Inline field registration — used by <FieldError /> to opt fields out of
// the shell's summary box automatically.
// ---------------------------------------------------------------------------

const useIsomorphicLayoutEffect = typeof window !== "undefined" ? useLayoutEffect : useEffect;

interface InlineFieldsContextValue {
  claim: (field: string) => void;
  unclaim: (field: string) => void;
}

const InlineFieldsContext = createContext<InlineFieldsContextValue | null>(null);

// ---------------------------------------------------------------------------
// Default UI — PathShell
// ---------------------------------------------------------------------------

export interface PathShellProps {
  /** The path definition to drive. Accepts a definition typed over any data. */
  path: PathDefinition;
  /**
   * An externally-managed engine — for example, the engine returned by
   * `restoreOrStart()` from `@daltonr/pathwrite-store`. When supplied, `PathShell` will skip its own
   * `start()` call and drive the UI from the provided engine instead.
   */
  engine?: PathEngine;
  /** Map of `"pathId:stepId"` → content for each step the shell can show, including sub-path steps. For a StepChoice, `stepId` is the selected inner step's id (`formId`). */
  steps: Record<string, ReactNode>;
  /** Initial data passed to `engine.start()`. Used when the shell starts its path: not when it restores one under `restoreKey`. */
  initialData?: PathData;
  /**
   * When set, this shell automatically saves its state into the nearest outer `PathShell`'s
   * data under this key on every change, and restores from that stored state on remount.
   *
   * Use this for nested shells (e.g. a tabbed inner shell inside a wizard step) so that
   * navigating away and back preserves both the inner data and the active tab:
   *
   * ```tsx
   * <PathShell path={detailsPath} restoreKey="details" initialData={DETAILS_INITIAL} ... />
   * ```
   *
   * The outer path stores `{ data, serializedState }` under `data[restoreKey]`
   * (`RestoreKeyValue`): the inner path's data — later steps in the outer path read inner
   * field values via `data.details?.data.fieldName` — and the inner engine's
   * `exportState()`. On remount the inner engine is rebuilt from that state with
   * `PathEngine.fromState()`, so the user resumes exactly where they were: same step, data,
   * attempted / visited state, and no `onEnter` / `onLeave` hooks re-run. When there is no
   * usable stored state (none yet, a value written before 0.13, or a path definition the
   * state no longer fits), the shell starts its path afresh from `initialData`.
   *
   * No-op when used on a top-level shell with no outer `PathShell` ancestor.
   */
  restoreKey?: string;
  /** If true, the path is started automatically on mount. Defaults to `true`. */
  autoStart?: boolean;
  /** Called when the path completes. Receives the final data. */
  onComplete?: (data: PathData) => void;
  /** Called when the path is cancelled. Receives the data at time of cancellation. */
  onCancel?: (data: PathData) => void;
  /** Called for every engine event. */
  onEvent?: (event: PathEvent) => void;
  /** Label for the Previous button. Defaults to `"Previous"`. */
  backLabel?: string;
  /** Label for the Next button. Defaults to `"Next"`. */
  nextLabel?: string;
  /** Label for the Complete button (shown on the last step). Defaults to `"Complete"`. */
  completeLabel?: string;
  /** Label shown on the Next/Complete button while an async operation is in progress. Defaults to `undefined` (button shows a CSS spinner but keeps its label). */
  loadingLabel?: string;
  /** Label for the Cancel button. Defaults to `"Cancel"`. */
  cancelLabel?: string;
  /**
   * How to ask before the Cancel button cancels a path that has a
   * `confirmCancel` question. Only `true` cancels. By default the shell asks
   * in a panel in place of its footer; supply this to use a dialog of your
   * own. Not used for a `cancel` you call yourself.
   */
  confirm?: (message: string, snapshot: PathSnapshot) => boolean | Promise<boolean>;
  /** Label for the button that keeps the path, in the panel that asks a `confirmCancel` question. Defaults to "Keep". */
  keepLabel?: string;
  /** Label for the button that cancels the path, in the same panel. Defaults to "Discard". */
  discardLabel?: string;
  /** If true, hide the Cancel button. Defaults to `false`. */
  hideCancel?: boolean;
  /** If true, hide the progress indicator. Also hidden automatically when the path has only one step. Defaults to `false`. */
  hideProgress?: boolean;
  /** If true, hide the footer (navigation buttons). Defaults to `false`. The error panel is still shown on async failure regardless of this prop. */
  hideFooter?: boolean;
  /** While true, the shell and its steps show errors (`usePathContext().showErrors`) before the user attempts Next. Useful when this shell is nested inside a step of an outer shell: bind to the outer snapshot's `hasAttemptedNext`. It does not touch the engine. */
  validateWhen?: boolean;
  /**
   * Shell layout mode:
   * - `"auto"` (default): Uses "form" for single-step top-level paths, "wizard" otherwise.
   * - `"wizard"`: Progress header + Back button on left, Cancel and Submit together on right.
   * - `"form"`: Progress header + Cancel on left, Submit alone on right. Back button never shown.
   * - `"tabs"`: No progress header, no footer. Use for tabbed interfaces with a custom tab bar inside the step body.
   */
  layout?: "wizard" | "form" | "auto" | "tabs";
  /** Optional extra CSS class on the root element. */
  className?: string;
  /** Render prop to replace the entire header (progress area). Receives the snapshot. */
  renderHeader?: (snapshot: PathSnapshot) => ReactNode;
  /** Render prop to replace the entire footer (navigation area). Receives the snapshot and actions. */
  renderFooter?: (snapshot: PathSnapshot, actions: PathShellActions) => ReactNode;
  /**
   * Controls whether the shell renders its auto-generated field-error summary box.
   * - `"summary"` (default): Shell renders the labeled error list below the step body.
   * - `"inline"`: Suppress the summary — handle errors inside the step template instead.
   * - `"both"`: Render the shell summary AND whatever the step template renders.
   */
  validationDisplay?: "summary" | "inline" | "both";
  /**
   * Controls how progress bars are arranged when a sub-path is active.
   * - `"merged"` (default): Root and sub-path bars in one card.
   * - `"split"`: Root and sub-path bars as separate cards.
   * - `"rootOnly"`: Only the root bar — sub-path bar hidden.
   * - `"activeOnly"`: Only the active (sub-path) bar — root bar hidden.
   */
  progressLayout?: ProgressLayout;
  /**
   * Services object passed through context to all step components.
   * Step components access it via `usePathContext<TData, TServices>()`.
   *
   * The same services object that was passed to your path factory function
   * should be passed here so step components can call service methods directly
   * (e.g. parameterised queries that depend on mid-step user input).
   *
   * @example
   * ```tsx
   * const svc = new LiveHiringServices();
   * const path = createHiringPath(svc);
   * <PathShell path={path} services={svc} steps={{ ... }} />
   * ```
   */
  services?: unknown;
  /**
   * Content to render when `snapshot.status === "completed"` (i.e. after the
   * path finishes with `completionBehaviour: "stayOnFinal"`).
   *
   * When provided, the shell replaces the step body with this content. If
   * omitted, a default "All done." panel is shown with a Restart button.
   *
   * Has no effect when `completionBehaviour` is `"dismiss"` or `"reset"`,
   * since those modes never produce a `"completed"` snapshot.
   */
  completionContent?: ReactNode;
}

export interface PathShellHandle {
  /** Restart the shell's current path with its original `initialData`, without unmounting. */
  restart: () => Promise<void>;
}

export interface PathShellActions {
  next: () => Promise<void>;
  previous: () => Promise<void>;
  cancel: () => Promise<void>;
  goToStep: (stepId: string, options?: { validateOnLeave?: boolean }) => Promise<void>;
  goToStepChecked: (stepId: string, options?: { validateOnLeave?: boolean }) => Promise<void>;
  setData: (key: string, value: unknown) => Promise<void>;
  /** Restart the root path with the `initialData` it was started with. */
  restart: () => Promise<void>;
  /** Re-issue the navigation that set `snapshot.error`, from the start (guards and hooks run again). See `PathEngine.retry()`. */
  retry: () => Promise<void>;
  /** Pause with intent to return, preserving all state. Emits `suspended`. */
  suspend: () => Promise<void>;
}

/**
 * Default UI shell that renders a progress indicator, step content, and navigation
 * buttons. Pass a `steps` map to define per-step content.
 *
 * ```tsx
 * <PathShell
 *   path={myPath} // myPath.id === "signup"
 *   initialData={{ name: "" }}
 *   onComplete={handleDone}
 *   steps={{
 *     "signup:details": <DetailsForm />,
 *     "signup:review": <ReviewPanel />,
 *   }}
 * />
 * ```
 */
export const PathShell = forwardRef<PathShellHandle, PathShellProps>(function PathShell(
  {
    path: pathDef,
    engine: externalEngine,
    steps,
    initialData = {},
    restoreKey,
    autoStart = true,
    onComplete,
    onCancel,
    onEvent,
    backLabel = "Previous",
    nextLabel = "Next",
    completeLabel = "Complete",
    loadingLabel,
    cancelLabel = "Cancel",
    confirm,
    keepLabel = "Keep",
    discardLabel = "Discard",
    hideCancel = false,
    hideProgress = false,
    hideFooter = false,
    layout = "auto",
    className,
    renderHeader,
    renderFooter,
    validationDisplay = "summary",
    progressLayout = "merged",
    services,
    validateWhen = false,
    completionContent,
  }: PathShellProps,
  ref
): ReactElement {
  // Read the outer PathShell's context BEFORE providing our own. Used for
  // restoreKey: the outer context is null when this is a top-level shell.
  const outerCtx = useContext(PathContext);

  // When remounting under restoreKey, rebuild the inner engine from the state the
  // previous instance exported, instead of starting the path and jumping to the
  // step (which re-ran onEnter/onLeave and lost attempted / visited state).
  const [restoredEngine] = useState<PathEngine | null>(() => {
    if (externalEngine || !restoreKey || !outerCtx) return null;
    const stored = outerCtx.path.snapshot?.data[restoreKey] as
      { serializedState?: SerializedPathState } | undefined;
    if (!stored || typeof stored !== "object" || !stored.serializedState) return null;
    try {
      return PathEngine.fromState(stored.serializedState, { [pathDef.id]: pathDef });
    } catch {
      return null; // unusable state (e.g. the path definition changed): start fresh below
    }
  });
  // The shell's own engine is created once; an `engine` prop — present at
  // mount or arriving later — always takes precedence and is adopted by usePath.
  const [ownEngine] = useState(() => restoredEngine ?? new PathEngine());
  const engine = externalEngine ?? ownEngine;

  const pathReturn = usePath({
    engine,
    onEvent(event) {
      onEvent?.(event);
      if (event.type === "completed") onComplete?.(event.data);
      if (event.type === "cancelled") onCancel?.(event.data);
      // Keep the outer data under restoreKey up to date: { data, serializedState }.
      if (restoreKey && outerCtx && event.type === "stateChanged") {
        const serializedState = engine.exportState();
        if (serializedState) {
          void outerCtx.path.setData(restoreKey, {
            data: event.snapshot.data,
            serializedState,
          } satisfies RestoreKeyValue);
        }
      }
    },
  });

  const {
    snapshot,
    start,
    next,
    previous,
    cancel,
    goToStep,
    goToStepChecked,
    setData,
    restart,
    retry,
    suspend,
  } = pathReturn;

  useImperativeHandle(ref, () => ({
    restart: () => restart(),
  }));

  // The question shown in place of the footer when Cancel needs confirming.
  const [question, setQuestion] = useState<CancelQuestion | null>(null);
  const [prompt] = useState(() => createCancelPrompt(setQuestion));
  useEffect(() => prompt.update(snapshot), [snapshot]);
  useEffect(() => () => prompt.answer(false), []);
  // The app's own cancels stay direct; only the shell's Cancel buttons ask.
  const pressCancel = () => confirmThenCancel(engine, confirm ?? prompt.ask);
  const asking = cancelQuestionApplies(question, snapshot) ? question : null;
  // Focus moves to Keep, the harmless choice, and back to Cancel after it.
  const keepRef = useRef<HTMLButtonElement>(null);
  const cancelRef = useRef<HTMLButtonElement>(null);
  const kept = useRef(false);
  useEffect(() => {
    if (asking) keepRef.current?.focus();
    else if (kept.current) cancelRef.current?.focus();
    kept.current = false;
  }, [asking]);
  const keep = () => {
    kept.current = true;
    prompt.answer(false);
  };

  // Auto-start on mount — skipped when an external engine is provided since
  // the caller is responsible for starting it (e.g. via restoreOrStart).
  const startedRef = useRef(false);
  useEffect(() => {
    if (autoStart && !startedRef.current && !externalEngine && !restoredEngine) {
      startedRef.current = true;
      // Nothing usable under restoreKey (none stored, or a definition the
      // stored state no longer fits): start fresh.
      void start(pathDef, initialData);
    }
  }, []);

  // Step content is keyed `pathId:stepId`. For a StepChoice the step shown is
  // the selected inner step, so its id (formId) is the one in the key.
  const stepContent = snapshot
    ? (steps[`${snapshot.pathId}:${snapshot.formId ?? snapshot.stepId}`] ?? null)
    : null;

  const contextValue: PathContextValue = { path: pathReturn, services: services ?? null, validateWhen };

  const effectiveHideProgress = hideProgress || layout === "tabs";
  const effectiveHideFooter = hideFooter || layout === "tabs";

  // Track which fields have been claimed by a <FieldError /> component so
  // they can be excluded from the summary box automatically. Counted, because
  // two of them may show the same field and one may be removed.
  const [claimedFields, setClaimedFields] = useState<ReadonlyMap<string, number>>(() => new Map());
  const inlineFieldsCtx = useState<InlineFieldsContextValue>(() => ({
    claim: (field) => setClaimedFields((prev) => new Map(prev).set(field, (prev.get(field) ?? 0) + 1)),
    unclaim: (field) =>
      setClaimedFields((prev) => {
        const next = new Map(prev);
        const left = (prev.get(field) ?? 0) - 1;
        if (left > 0) next.set(field, left);
        else next.delete(field);
        return next;
      }),
  }))[0];

  if (!snapshot) {
    return createElement(
      PathContext.Provider,
      { value: contextValue },
      createElement(
        "div",
        { className: cls("pw-shell", className) },
        createElement(
          "div",
          { className: "pw-shell__empty" },
          createElement("p", null, "No active path."),
          !autoStart &&
            createElement(
              "button",
              {
                type: "button",
                className: "pw-shell__start-btn",
                onClick: () => start(pathDef, initialData),
              },
              "Start"
            )
        )
      )
    );
  }

  if (snapshot.status === "completed") {
    const showCompletionProgress = !effectiveHideProgress && snapshot.stepCount > 1;
    return createElement(
      PathContext.Provider,
      { value: contextValue },
      createElement(
        "div",
        { className: cls("pw-shell", className) },
        showCompletionProgress && defaultHeader(snapshot),
        createElement(
          "div",
          { className: "pw-shell__body" },
          completionContent ??
            createElement(
              "div",
              { className: "pw-shell__completion" },
              createElement("p", { className: "pw-shell__completion-message" }, "All done."),
              createElement(
                "button",
                {
                  type: "button",
                  className: "pw-shell__completion-restart",
                  onClick: () => restart(),
                },
                "Start over"
              )
            )
        )
      )
    );
  }

  const actions: PathShellActions = {
    next,
    previous,
    cancel,
    goToStep,
    goToStepChecked,
    setData,
    restart: () => restart(),
    retry: () => retry(),
    suspend: () => suspend(),
  };

  const showRoot = !effectiveHideProgress && !!snapshot.rootProgress && progressLayout !== "activeOnly";
  const showActive =
    !effectiveHideProgress &&
    (renderHeader
      ? true
      : (snapshot.stepCount > 1 || snapshot.nestingLevel > 0) && progressLayout !== "rootOnly");

  const showErrors = errorsShown(snapshot, validateWhen);
  // Field errors/warnings not claimed by a <FieldError /> go into the summary box.
  const summaryErrors = Object.fromEntries(
    Object.entries(snapshot.fieldErrors).filter(([k]) => !claimedFields.has(k))
  );
  const summaryWarnings = Object.fromEntries(
    Object.entries(snapshot.fieldWarnings).filter(([k]) => !claimedFields.has(k))
  );

  const hasWarnings = Object.keys(summaryWarnings).length > 0;

  return createElement(
    InlineFieldsContext.Provider,
    { value: inlineFieldsCtx },
    createElement(
      PathContext.Provider,
      { value: contextValue },
      createElement(
        "div",
        {
          className: cls(
            "pw-shell",
            progressLayout !== "merged" && `pw-shell--progress-${progressLayout}`,
            className
          ),
        },
        // Root progress — persistent top-level bar visible during sub-paths
        showRoot && defaultRootProgress(snapshot.rootProgress!),
        // Header — progress indicator (active path)
        showActive &&
          (renderHeader
            ? renderHeader(snapshot)
            : (snapshot.stepCount > 1 || snapshot.nestingLevel > 0) && defaultHeader(snapshot)),
        // Body — step content
        createElement("div", { className: "pw-shell__body" }, stepContent),
        // Validation messages — suppressed when validationDisplay="inline", or when all fields are claimed inline
        validationDisplay !== "inline" &&
          showErrors &&
          Object.keys(summaryErrors).length > 0 &&
          createElement(
            "div",
            { role: "alert" },
            createElement(
              "ul",
              { className: "pw-shell__validation" },
              ...Object.entries(summaryErrors).map(([key, msg]) =>
                createElement(
                  "li",
                  { key, className: "pw-shell__validation-item" },
                  key !== "_" &&
                    createElement("span", { className: "pw-shell__validation-label" }, formatFieldKey(key)),
                  msg
                )
              )
            )
          ),
        // Warning messages — non-blocking, shown immediately (no hasAttemptedNext gate).
        // A polite live region is only read out if it was there before its content,
        // so it is always present. Out of the flow while empty, to take no gap.
        validationDisplay !== "inline" &&
          createElement(
            "div",
            { role: "status", style: hasWarnings ? undefined : { position: "absolute" } },
            hasWarnings &&
              createElement(
                "ul",
                { className: "pw-shell__warnings" },
                ...Object.entries(summaryWarnings).map(([key, msg]) =>
                  createElement(
                    "li",
                    { key, className: "pw-shell__warnings-item" },
                    key !== "_" &&
                      createElement("span", { className: "pw-shell__warnings-label" }, formatFieldKey(key)),
                    msg
                  )
                )
              )
          ),
        // Blocking error — guard returned { allowed: false, reason }
        validationDisplay !== "inline" &&
          showErrors &&
          snapshot.blockingError &&
          createElement(
            "p",
            { className: "pw-shell__blocking-error", role: "alert" },
            snapshot.blockingError
          ),
        // Error panel — replaces footer when an async operation has failed
        snapshot.status === "error" && snapshot.error
          ? defaultErrorPanel(snapshot, actions)
          : // Footer — navigation buttons
            !effectiveHideFooter
            ? renderFooter
              ? renderFooter(snapshot, actions)
              : asking
                ? defaultConfirmPanel(asking.message, snapshot, {
                    keepLabel,
                    discardLabel,
                    keepRef,
                    onKeep: keep,
                    onDiscard: () => prompt.answer(true),
                  })
                : defaultFooter(snapshot, actions, {
                    backLabel,
                    nextLabel,
                    completeLabel,
                    loadingLabel,
                    cancelLabel,
                    hideCancel,
                    layout,
                    onCancel: pressCancel,
                    cancelRef,
                  })
            : null
      )
    )
  );
});

// ---------------------------------------------------------------------------
// Root progress (compact top-level bar visible during sub-paths)
// ---------------------------------------------------------------------------

function defaultRootProgress(root: RootProgress): ReactElement {
  return createElement(
    "div",
    { className: "pw-shell__root-progress" },
    createElement(
      "div",
      { className: "pw-shell__steps", role: "list" },
      ...root.steps.map((step, i) =>
        createElement(
          "div",
          {
            key: step.id,
            className: cls("pw-shell__step", `pw-shell__step--${step.status}`),
            role: "listitem",
            "aria-current": step.status === "current" ? "step" : undefined,
          },
          createElement(
            "span",
            { className: "pw-shell__step-dot" },
            step.status === "completed" ? "✓" : String(i + 1)
          ),
          createElement("span", { className: "pw-shell__step-label" }, step.title ?? step.id)
        )
      )
    ),
    createElement(
      "div",
      { className: "pw-shell__track" },
      createElement("div", {
        className: "pw-shell__track-fill",
        style: { width: `${root.progress * 100}%` },
      })
    )
  );
}

// ---------------------------------------------------------------------------
// Default header (progress indicator)
// ---------------------------------------------------------------------------

function defaultHeader(snapshot: PathSnapshot): ReactElement {
  return createElement(
    "div",
    { className: "pw-shell__header" },
    createElement(
      "div",
      { className: "pw-shell__steps", role: "list" },
      ...snapshot.steps.map((step, i) =>
        createElement(
          "div",
          {
            key: step.id,
            className: cls("pw-shell__step", `pw-shell__step--${step.status}`),
            role: "listitem",
            "aria-current": step.status === "current" ? "step" : undefined,
          },
          createElement(
            "span",
            { className: "pw-shell__step-dot" },
            step.status === "completed" ? "✓" : String(i + 1)
          ),
          createElement("span", { className: "pw-shell__step-label" }, step.title ?? step.id)
        )
      )
    ),
    createElement(
      "div",
      { className: "pw-shell__track" },
      createElement("div", {
        className: "pw-shell__track-fill",
        style: { width: `${snapshot.progress * 100}%` },
      })
    )
  );
}

// ---------------------------------------------------------------------------
// Default error panel
// ---------------------------------------------------------------------------

function defaultErrorPanel(snapshot: PathSnapshot, actions: PathShellActions): ReactElement {
  const { error, hasPersistence } = snapshot;
  if (!error) return createElement("div", null);
  const escalated = error.retryCount >= 2;
  const title = escalated ? "Still having trouble." : "Something went wrong.";
  const phaseMsg = errorPhaseMessage(error.phase);

  return createElement(
    "div",
    { className: "pw-shell__error", role: "alert" },
    createElement("div", { className: "pw-shell__error-title" }, title),
    createElement(
      "div",
      { className: "pw-shell__error-message" },
      phaseMsg,
      error.message && ` ${error.message}`
    ),
    createElement(
      "div",
      { className: "pw-shell__error-actions" },
      !escalated &&
        createElement(
          "button",
          {
            type: "button",
            className: "pw-shell__btn pw-shell__btn--retry",
            onClick: actions.retry,
          },
          "Try again"
        ),
      hasPersistence &&
        createElement(
          "button",
          {
            type: "button",
            className: cls("pw-shell__btn", escalated ? "pw-shell__btn--retry" : "pw-shell__btn--suspend"),
            onClick: actions.suspend,
          },
          "Save and come back later"
        ),
      escalated &&
        !hasPersistence &&
        createElement(
          "button",
          {
            type: "button",
            className: "pw-shell__btn pw-shell__btn--retry",
            onClick: actions.retry,
          },
          "Try again"
        )
    )
  );
}

// ---------------------------------------------------------------------------
// Default confirm panel — asks a path's confirmCancel question
// ---------------------------------------------------------------------------

function defaultConfirmPanel(
  message: string,
  snapshot: PathSnapshot,
  panel: {
    keepLabel: string;
    discardLabel: string;
    keepRef: Ref<HTMLButtonElement>;
    onKeep: () => void;
    onDiscard: () => void;
  }
): ReactElement {
  return createElement(
    "div",
    {
      // Keyed, so that the footer's elements are not reused for it: focus has to
      // move to a new button for a screen reader to announce the panel.
      key: "confirm",
      className: "pw-shell__confirm",
      role: "group",
      "aria-label": message,
      onKeyDown: (e: KeyboardEvent) => {
        if (e.key !== "Escape") return;
        // Not also for a dialog around the shell.
        e.preventDefault();
        e.stopPropagation();
        panel.onKeep();
      },
    },
    createElement("p", { className: "pw-shell__confirm-message" }, message),
    createElement(
      "div",
      { className: "pw-shell__confirm-actions" },
      createElement(
        "button",
        {
          type: "button",
          ref: panel.keepRef,
          className: "pw-shell__btn pw-shell__btn--keep",
          onClick: panel.onKeep,
        },
        panel.keepLabel
      ),
      createElement(
        "button",
        {
          type: "button",
          className: "pw-shell__btn pw-shell__btn--discard",
          disabled: snapshot.pending !== null,
          onClick: panel.onDiscard,
        },
        panel.discardLabel
      )
    )
  );
}

// ---------------------------------------------------------------------------
// Default footer (navigation buttons)
// ---------------------------------------------------------------------------

interface FooterLabels {
  backLabel: string;
  nextLabel: string;
  completeLabel: string;
  loadingLabel?: string;
  cancelLabel: string;
  hideCancel: boolean;
  layout: "wizard" | "form" | "auto" | "tabs";
  onCancel: () => void;
  cancelRef: Ref<HTMLButtonElement>;
}

function defaultFooter(
  snapshot: PathSnapshot,
  actions: PathShellActions,
  labels: FooterLabels
): ReactElement {
  // Auto-detect layout: single-step top-level paths use "form", everything else uses "wizard"
  const resolvedLayout =
    labels.layout === "auto" || labels.layout === "tabs"
      ? snapshot.stepCount === 1 && snapshot.nestingLevel === 0
        ? "form"
        : "wizard"
      : labels.layout;

  const isFormMode = resolvedLayout === "form";

  return createElement(
    "div",
    { className: "pw-shell__footer" },
    createElement(
      "div",
      { className: "pw-shell__footer-left" },
      // Form mode: Cancel on the left
      isFormMode &&
        !labels.hideCancel &&
        createElement(
          "button",
          {
            type: "button",
            className: "pw-shell__btn pw-shell__btn--cancel",
            disabled: snapshot.pending !== null,
            ref: labels.cancelRef,
            onClick: labels.onCancel,
          },
          labels.cancelLabel
        ),
      // Wizard mode: Back on the left
      !isFormMode &&
        !snapshot.isFirstStep &&
        createElement(
          "button",
          {
            type: "button",
            className: "pw-shell__btn pw-shell__btn--back",
            disabled: snapshot.pending !== null || !snapshot.canMovePrevious,
            onClick: actions.previous,
          },
          labels.backLabel
        )
    ),
    createElement(
      "div",
      { className: "pw-shell__footer-right" },
      // Wizard mode: Cancel on the right
      !isFormMode &&
        !labels.hideCancel &&
        createElement(
          "button",
          {
            type: "button",
            className: "pw-shell__btn pw-shell__btn--cancel",
            disabled: snapshot.pending !== null,
            ref: labels.cancelRef,
            onClick: labels.onCancel,
          },
          labels.cancelLabel
        ),
      // Both modes: Submit on the right
      createElement(
        "button",
        {
          type: "button",
          className: cls(
            "pw-shell__btn pw-shell__btn--next",
            snapshot.pending !== null && "pw-shell__btn--loading"
          ),
          disabled: snapshot.pending !== null,
          onClick: actions.next,
        },
        snapshot.pending !== null && labels.loadingLabel
          ? labels.loadingLabel
          : snapshot.isLastStep
            ? labels.completeLabel
            : labels.nextLabel
      )
    )
  );
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function cls(...parts: (string | undefined | false | null)[]): string {
  return parts.filter(Boolean).join(" ");
}

// ---------------------------------------------------------------------------
// Re-export core types for convenience
// ---------------------------------------------------------------------------

export type {
  PathData,
  FieldErrors,
  PathDefinition,
  PathEvent,
  PathSnapshot,
  PathStep,
  PathStepContext,
  ProgressLayout,
  RootProgress,
  SerializedPathState,
  RestoreKeyValue,
  StepChoice,
  StepStatus,
} from "@daltonr/pathwrite-core";

export { PathEngine, confirmThenCancel } from "@daltonr/pathwrite-core";
