import {
  createContext,
  createElement,
  forwardRef,
  useCallback,
  useContext,
  useEffect,
  useImperativeHandle,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import type { PropsWithChildren, ReactElement, ReactNode } from "react";
import {
  AccessibilityInfo,
  View,
  Text,
  Pressable,
  ScrollView,
  StyleSheet,
  ActivityIndicator,
  KeyboardAvoidingView,
  Platform,
} from "react-native";
import type { StyleProp, ViewStyle } from "react-native";
import {
  PathData,
  PathDefinition,
  PathEngine,
  PathEvent,
  PathSnapshot,
  ProgressLayout,
  RootProgress,
  shellLabels,
  type ShellLabelsProp,
  CancelQuestion,
  cancelQuestionApplies,
  confirmThenCancel,
  createCancelPrompt,
  nestedShellState,
  restoreNestedShell,
} from "@daltonr/pathwrite-core";

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export interface UsePathOptions<TData extends PathData = PathData> {
  /**
   * An externally-managed `PathEngine` to subscribe to — for example, one
   * returned by `restoreOrStart()` from `@daltonr/pathwrite-store`.
   *
   * When provided:
   * - `usePath` will **not** create its own engine.
   * - The snapshot is seeded immediately from the engine's current state.
   * - The engine lifecycle (start / cleanup) is the **caller's responsibility**.
   */
  engine?: PathEngine<TData>;
  /** Called for every engine event. The callback ref is kept current — changing it does not re-subscribe. */
  onEvent?: (event: PathEvent<TData>) => void;
}

export interface UsePathReturn<TData extends PathData = PathData> {
  /** Current path snapshot, or `null` when no path is active. Triggers a re-render on change. */
  snapshot: PathSnapshot<TData> | null;
  /** Start (or restart) a path. When `TData` is specified, the definition and initial data are type-checked against it. */
  start: (path: PathDefinition<TData>, initialData?: Partial<TData>) => Promise<void>;
  /** Push a sub-path onto the stack. A sub-path has its own data, so any definition is accepted. */
  startSubPath: (
    path: PathDefinition,
    initialData?: PathData,
    meta?: Record<string, unknown>
  ) => Promise<void>;
  /** Advance one step. Completes the path on the last step. */
  next: () => Promise<void>;
  /** Go back one step. */
  previous: () => Promise<void>;
  /** Cancel the active path (or sub-path). */
  cancel: () => Promise<void>;
  /** Jump directly to a step by ID, bypassing guards and shouldSkip. Pass `{ validateOnLeave: true }` to mark the departing step as attempted before navigating. */
  goToStep: (stepId: string, options?: { validateOnLeave?: boolean }) => Promise<void>;
  /** Jump directly to a step by ID, checking the current step's guard first. */
  goToStepChecked: (stepId: string, options?: { validateOnLeave?: boolean }) => Promise<void>;
  /** Update a single data value. When `TData` is specified, key and value are type-checked. */
  setData: <K extends string & keyof TData>(key: K, value: TData[K]) => Promise<void>;
  /** Reset the current step's data to what it was when the step was entered. */
  resetStep: () => Promise<void>;
  /** Tear down any active path (without firing hooks) and immediately restart the root path with the `initialData` from the original `start()`. Takes no arguments. */
  restart: () => Promise<void>;
  /** Re-issues the navigation that set `snapshot.error`, from the start (guards and hooks run again). Increments `retryCount` on repeated failure. No-op when there is no pending error. */
  retry: () => Promise<void>;
  /** Pauses the path with intent to return. Emits `suspended`. All state is preserved. */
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

  const onEventRef = useRef(options?.onEvent);
  onEventRef.current = options?.onEvent;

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

  // Third argument: server snapshot, needed for static / server rendering
  // (e.g. Expo Router web export) — without it React throws.
  const snapshot = useSyncExternalStore(subscribe, getSnapshot, getSnapshot);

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

/** True inside a `PathShell`'s step. Not `PathContext`: a `PathProvider` sets that too, and does nothing about the keyboard. */
const InsideShellContext = createContext(false);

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
 * `TData` narrows `snapshot.data`; `TServices` types the `services` value.
 *
 * `showErrors` says whether to show `fieldErrors` now: true once the user has
 * attempted Next, after `validate()`, or while the shell's `validateWhen` prop
 * is true. Read it rather than `snapshot.hasAttemptedNext`, so a nested shell's
 * steps honour `validateWhen`.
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
// PathShell — React Native UI
// ---------------------------------------------------------------------------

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
  restart: () => Promise<void>;
  retry: () => Promise<void>;
  suspend: () => Promise<void>;
}

export interface PathShellProps {
  /** The path definition to drive. Accepts a definition typed over any data. */
  path: PathDefinition;
  /** An externally-managed engine. When supplied, PathShell skips its own start() call. */
  engine?: PathEngine;
  /** Map of `"pathId:stepId"` → React Native content for each step the shell can show, including sub-path steps. For a StepChoice, `stepId` is the selected inner step's id (`formId`). */
  steps: Record<string, ReactNode>;
  /** Initial data passed to `engine.start()`. Used when the shell starts its path: not when it restores one under `restoreKey`. */
  initialData?: PathData;
  /**
   * When set, this shell automatically saves its state into the nearest outer `PathShell`'s
   * data under this key on every change, and restores from that stored state on remount.
   * No-op when used on a top-level shell with no outer `PathShell` ancestor.
   *
   * The stored value is `{ data, serializedState }` (`RestoreKeyValue`): the inner path's
   * data, for the outer path to read, and the inner engine's `exportState()`. On remount the
   * inner engine is rebuilt from that state with `PathEngine.fromState()`, so the user
   * resumes exactly where they were: same step, data, attempted / visited state, and no
   * `onEnter` / `onLeave` hooks re-run. When there is no usable stored state (none yet, a
   * value written before 0.13, or a path definition the state no longer fits), the shell
   * starts its path afresh from `initialData`.
   */
  restoreKey?: string;
  /** If true, the path is started automatically on mount. Defaults to true. */
  autoStart?: boolean;
  /** Called when the path completes. */
  onComplete?: (data: PathData) => void;
  /** Called when the path is cancelled. */
  onCancel?: (data: PathData) => void;
  /** Called for every engine event. */
  onEvent?: (event: PathEvent) => void;
  /**
   * Texts to use instead of the shell's own, for wording or translation. See {@link ShellLabels}.
   * A function gives different ones for each path or step: it is called with the snapshot,
   * or `null` while no path is running.
   */
  labels?: ShellLabelsProp;
  /**
   * How to ask before the Cancel button cancels a path that has a
   * `confirmCancel` question. Only `true` cancels. By default the shell asks
   * in a panel in place of its footer; supply this to use a dialog of your
   * own. Not used for a `cancel` you call yourself.
   */
  confirm?: (message: string, snapshot: PathSnapshot) => boolean | Promise<boolean>;
  /** If true, hide the Cancel button. */
  hideCancel?: boolean;
  /** If true, hide the progress dots. Also hidden automatically when the path has only one step. */
  hideProgress?: boolean;
  /**
   * Which progress indicators to show while a sub-path is active: `"merged"`
   * (default) shows the root path's bar above the active path's dots,
   * `"rootOnly"` only the root bar, `"activeOnly"` only the active dots.
   */
  progressLayout?: ProgressLayout;
  /** If true, hide the footer (navigation buttons). Defaults to `false`. The error panel is still shown on async failure regardless of this prop. */
  hideFooter?: boolean;
  /** While true, the shell and its steps show errors (`usePathContext().showErrors`) before the user attempts Next. Useful when this shell is nested inside a step of an outer shell: bind to the outer snapshot's `hasAttemptedNext`. It does not touch the engine. */
  validateWhen?: boolean;
  /**
   * Shell layout mode:
   * - `"auto"` (default): "form" for single-step top-level paths, "wizard" otherwise.
   * - `"wizard"`: Progress header + Back on left, Cancel and Next on right.
   * - `"form"`: Progress header + Cancel on left, Next alone on right.
   * - `"tabs"`: No progress header, no footer. Use for tabbed interfaces with a custom tab bar inside the step body.
   */
  layout?: "wizard" | "form" | "auto" | "tabs";
  /**
   * Controls whether the shell renders its auto-generated field-error summary box.
   * - `"summary"` (default): Shell renders the labeled error list below the step body.
   * - `"inline"`: Suppress the summary — handle errors inside the step component instead.
   * - `"both"`: Render the shell summary AND whatever the step component renders.
   */
  validationDisplay?: "summary" | "inline" | "both";
  /** Render prop to replace the header (progress area). */
  renderHeader?: (snapshot: PathSnapshot) => ReactNode;
  /** Render prop to replace the footer (navigation area). */
  renderFooter?: (snapshot: PathSnapshot, actions: PathShellActions) => ReactNode;
  /** Style override for the root container. */
  style?: StyleProp<ViewStyle>;
  /**
   * How far below the top of the screen the shell sits, for keeping its fields
   * and buttons above the on-screen keyboard. By default the shell measures this
   * itself. A shell inside a step of another leaves the keyboard to the outer
   * one, unless this is set (e.g. because it is shown in a `Modal`).
   */
  keyboardVerticalOffset?: number;
  /**
   * When `true`, replaces the `ScrollView` body wrapper with a plain `View`.
   * Use this when the step content contains a `FlatList`, `SectionList`, or
   * other virtualized list to avoid the "VirtualizedList inside ScrollView"
   * warning. The step is then responsible for managing its own scroll.
   */
  disableBodyScroll?: boolean;
  /**
   * Services object passed through context to all step components.
   * Step components access it via `usePathContext<TData, TServices>()`.
   */
  services?: unknown;
  /**
   * Content to render when `snapshot.status === "completed"` (i.e. after the
   * path finishes with `completionBehaviour: "stayOnFinal"`). Defaults to a
   * simple "All done." panel with a Restart button.
   */
  completionContent?: ReactNode;
}

/**
 * How long to wait before having iOS read out a message. After a refused Next
 * the messages push the button down, so VoiceOver says its name again. On a
 * real iPhone that cut off, or dropped, a message sent at once, even when
 * queued. 300 ms was enough there, so this leaves some room.
 */
const ANNOUNCE_AFTER_MS = 600;

/**
 * Has iOS read this out after what it is already saying. The Jest setup of older
 * React Native versions leaves the queueing call out, so it may be missing.
 */
function announceInTurn(message: string): void {
  if (AccessibilityInfo.announceForAccessibilityWithOptions) {
    AccessibilityInfo.announceForAccessibilityWithOptions(message, { queue: true });
  } else {
    AccessibilityInfo.announceForAccessibility(message);
  }
}

/**
 * Default UI shell for React Native. Renders a progress dot indicator,
 * step content, and navigation buttons.
 *
 * ```tsx
 * <PathShell
 *   path={myPath} // myPath.id === "signup"
 *   initialData={{ name: "" }}
 *   onComplete={handleDone}
 *   steps={{
 *     "signup:details": <DetailsStep />,
 *     "signup:review":  <ReviewStep />,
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
    labels,
    confirm,
    hideCancel = false,
    hideProgress = false,
    progressLayout = "merged",
    hideFooter = false,
    layout = "auto",
    validationDisplay = "summary",
    renderHeader,
    renderFooter,
    style,
    keyboardVerticalOffset,
    disableBodyScroll = false,
    services,
    validateWhen = false,
    completionContent,
  }: PathShellProps,
  ref
): ReactElement {
  const outerCtx = useContext(PathContext);
  const insideShell = useContext(InsideShellContext);

  // KeyboardAvoidingView only knows its position within its parent, so anything
  // above the shell would leave the footer that much under the keyboard.
  const shellRef = useRef<View>(null);
  const [screenTop, setScreenTop] = useState(0);
  const measureTop = () => shellRef.current?.measureInWindow((_x, y) => setScreenTop(y));

  // When remounting under restoreKey, rebuild the inner engine from the state the
  // previous instance exported, instead of starting the path and jumping to the
  // step (which re-ran onEnter/onLeave and lost attempted / visited state).
  const [restoredEngine] = useState<PathEngine | null>(() => {
    if (externalEngine || !restoreKey || !outerCtx) return null;
    return restoreNestedShell(pathDef, outerCtx.path.snapshot?.data[restoreKey]);
  });
  // The shell's own engine is created once; an `engine` prop — present at
  // mount or arriving later — always takes precedence and is adopted by usePath.
  const [ownEngine] = useState(() => restoredEngine ?? new PathEngine());
  const engine = externalEngine ?? ownEngine;

  // Set when Next finishes, whether it moved or was refused, until announced.
  const nextFinished = useRef(false);
  const pathReturn = usePath({
    engine,
    onEvent(event) {
      onEvent?.(event);
      if (event.type === "stateChanged" && event.snapshot.pending === null) {
        if (event.cause === "next" || event.cause === "goToStepChecked") nextFinished.current = true;
      }
      if (event.type === "completed") onComplete?.(event.data);
      if (event.type === "cancelled") onCancel?.(event.data);
      if (restoreKey && outerCtx) {
        const state = nestedShellState(event, engine, pathDef);
        if (state) void outerCtx.path.setData(restoreKey, state);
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

  const text = shellLabels(labels, snapshot);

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
  // iOS has no live regions, so a panel that takes the footer's place is
  // announced here. On Android its accessibilityLiveRegion does it.
  const errorMessage = snapshot?.status === "error" ? (snapshot.error?.message ?? "") : null;
  const errorPhase = snapshot?.error?.phase;
  const announcement =
    asking?.message ??
    (errorMessage !== null && errorPhase ? `${text.errorMessage(errorPhase)} ${errorMessage}`.trim() : null);
  useEffect(() => {
    if (announcement && Platform.OS === "ios") AccessibilityInfo.announceForAccessibility(announcement);
  }, [announcement]);

  // The messages above the footer, for iOS too. A message is announced when it
  // appears, so typing does not repeat the ones already there. After a refused
  // Next every error is announced again, or a second press would get silence.
  const waiting = useRef<string[]>([]);
  const announceTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const announced = useRef<{ step: string; messages: string[] }>({ step: "", messages: [] });
  useEffect(() => {
    if (Platform.OS !== "ios" || snapshot?.pending) return;
    if (snapshot === null) {
      announced.current = { step: "", messages: [] };
      return;
    }
    const step = `${snapshot.runId}:${snapshot.nestingLevel}:${snapshot.pathId}:${snapshot.stepId}`;
    const before = announced.current.step === step ? announced.current.messages : [];
    const refused = nextFinished.current;
    nextFinished.current = false;

    const lines = (messages: Record<string, string>) =>
      Object.entries(messages).map(([key, msg]) => (key === "_" ? msg : `${text.fieldName(key)}: ${msg}`));
    const inShell = validationDisplay !== "inline";
    const showErrors = inShell && errorsShown(snapshot, validateWhen);
    const errors = showErrors ? lines(snapshot.fieldErrors) : [];
    if (showErrors && snapshot.blockingError) errors.push(snapshot.blockingError);
    const warnings = inShell ? lines(snapshot.fieldWarnings) : [];
    announced.current = { step, messages: [...errors, ...warnings] };

    const isNew = (message: string) => !before.includes(message);
    const toSay = [...(refused ? errors : errors.filter(isNew)), ...warnings.filter(isNew)];
    if (toSay.length === 0) return;
    waiting.current.push(...toSay);
    announceTimer.current ??= setTimeout(() => {
      announceTimer.current = undefined;
      // Leave out what was put right, or left behind, during the wait.
      const still = announced.current.messages.filter((message) => waiting.current.includes(message));
      waiting.current = [];
      if (still.length > 0) announceInTurn(still.join("\n"));
    }, ANNOUNCE_AFTER_MS);
  }, [snapshot, validateWhen, validationDisplay]);
  useEffect(
    () => () => {
      clearTimeout(announceTimer.current);
      announceTimer.current = undefined;
    },
    []
  );

  const startedRef = useRef(false);
  useEffect(() => {
    if (autoStart && !startedRef.current && !externalEngine && !restoredEngine) {
      startedRef.current = true;
      // Nothing usable under restoreKey (none stored, or a definition the
      // stored state no longer fits): start fresh.
      void start(pathDef, initialData);
    }
  }, []);

  // Step content is keyed `pathId:stepId`; for a StepChoice, the inner step's id.
  const stepContent = snapshot
    ? (steps[`${snapshot.pathId}:${snapshot.formId ?? snapshot.stepId}`] ?? null)
    : null;

  const contextValue: PathContextValue = { path: pathReturn, services: services ?? null, validateWhen };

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

  if (!snapshot) {
    return (
      <PathContext.Provider value={contextValue}>
        <View style={[styles.shell, style]}>
          <View style={styles.emptyState}>
            <Text style={styles.emptyText}>{text.noActivePath}</Text>
            {!autoStart && (
              <Pressable
                style={styles.btnPrimary}
                onPress={() => start(pathDef, initialData)}
                accessibilityRole="button"
                accessibilityLabel={text.start}
              >
                <Text style={styles.btnPrimaryText}>{text.start}</Text>
              </Pressable>
            )}
          </View>
        </View>
      </PathContext.Provider>
    );
  }

  const effectiveHideProgress = hideProgress || layout === "tabs";

  // Default progress dots for the active path (also shown, all ticked, above
  // the completion panel — like the other shells).
  const renderDots = (snap: PathSnapshot): ReactElement => (
    <View style={styles.header} testID="pw-progress">
      <View style={styles.stepper}>
        {snap.steps.map((step, i) => (
          <View
            key={step.id}
            style={[
              styles.dot,
              step.status === "completed" && styles.dotCompleted,
              step.status === "current" && styles.dotCurrent,
            ]}
            // accessible: React Native applies the label only to an
            // accessibility element; a plain View's label is ignored and its
            // child ("1") is read instead.
            accessible
            accessibilityLabel={text.step(i + 1, snap.steps.length, step.status)}
          >
            <Text style={[styles.dotLabel, step.status === "upcoming" && styles.dotLabelUpcoming]}>
              {step.status === "completed" ? "✓" : String(i + 1)}
            </Text>
          </View>
        ))}
      </View>
      {(() => {
        const cur = snap.steps.find((s) => s.status === "current");
        const title = cur?.title ?? cur?.id;
        return title ? <Text style={styles.stepTitle}>{title}</Text> : null;
      })()}
      <View
        style={styles.track}
        // As with the dots: without accessible, the role and value apply to nothing.
        accessible
        accessibilityRole="progressbar"
        accessibilityValue={{
          now: Math.round(snap.progress * 100),
          min: 0,
          max: 100,
          text: text.step(snap.stepIndex + 1, snap.stepCount),
        }}
      >
        <View style={[styles.trackFill, { width: `${snap.progress * 100}%` }]} />
      </View>
    </View>
  );

  // Root path progress, shown above the active path while a sub-path runs.
  const renderRootProgress = (root: RootProgress): ReactElement => (
    <View style={styles.header} testID="pw-root-progress">
      <View style={styles.stepper}>
        {root.steps.map((step, i) => (
          <View
            key={step.id}
            style={[
              styles.dot,
              step.status === "completed" && styles.dotCompleted,
              step.status === "current" && styles.dotCurrent,
            ]}
            accessible
            accessibilityLabel={text.step(i + 1, root.steps.length, step.status)}
          >
            <Text style={[styles.dotLabel, step.status === "upcoming" && styles.dotLabelUpcoming]}>
              {step.status === "completed" ? "✓" : String(i + 1)}
            </Text>
          </View>
        ))}
      </View>
      <View style={styles.track}>
        <View style={[styles.trackFill, { width: `${root.progress * 100}%` }]} />
      </View>
    </View>
  );

  if (snapshot.status === "completed") {
    return (
      <PathContext.Provider value={contextValue}>
        <View style={[styles.shell, style]}>
          {!effectiveHideProgress &&
            (renderHeader ? renderHeader(snapshot) : snapshot.stepCount > 1 && renderDots(snapshot))}
          {completionContent ?? (
            <View style={styles.completionPanel}>
              <Text style={styles.completionMessage}>{text.allDone}</Text>
              <Pressable
                style={styles.btnPrimary}
                onPress={() => restart()}
                accessibilityRole="button"
                accessibilityLabel={text.startOver}
              >
                <Text style={styles.btnPrimaryText}>{text.startOver}</Text>
              </Pressable>
            </View>
          )}
        </View>
      </PathContext.Provider>
    );
  }

  const effectiveHideFooter = hideFooter || layout === "tabs";
  const resolvedLayout =
    layout === "auto" || layout === "tabs"
      ? snapshot.stepCount === 1 && snapshot.nestingLevel === 0
        ? "form"
        : "wizard"
      : layout;
  const isFormMode = resolvedLayout === "form";
  // A custom header is the consumer's decision: show it whenever progress is
  // not hidden, even for a single-step path. Only the default dots hide for
  // one step (same rule as the React shell).
  // It replaces the whole progress area, the root bar included.
  const showRoot =
    !effectiveHideProgress && !renderHeader && !!snapshot.rootProgress && progressLayout !== "activeOnly";
  const showProgress =
    !effectiveHideProgress &&
    (renderHeader
      ? true
      : (snapshot.stepCount > 1 || snapshot.nestingLevel > 0) && progressLayout !== "rootOnly");

  const showErrors = errorsShown(snapshot, validateWhen);

  return (
    <PathContext.Provider value={contextValue}>
      <InsideShellContext.Provider value={true}>
        <View ref={shellRef} style={[styles.shell, style]} onLayout={measureTop}>
          <KeyboardAvoidingView
            style={styles.keyboardArea}
            behavior={Platform.OS === "ios" ? "padding" : undefined}
            enabled={!insideShell || keyboardVerticalOffset !== undefined}
            keyboardVerticalOffset={keyboardVerticalOffset ?? screenTop}
          >
            {/* Root progress — persistent top-level bar visible during sub-paths */}
            {showRoot && renderRootProgress(snapshot.rootProgress!)}
            {/* Header — progress dots or custom */}
            {showProgress && (renderHeader ? renderHeader(snapshot) : renderDots(snapshot))}

            {/* Body — step content */}
            {disableBodyScroll ? (
              <View style={[styles.body, styles.bodyContent]}>{stepContent}</View>
            ) : (
              <ScrollView style={styles.body} contentContainerStyle={styles.bodyContent}>
                {stepContent}
              </ScrollView>
            )}

            {/* Validation messages */}
            {validationDisplay !== "inline" && showErrors && Object.keys(snapshot.fieldErrors).length > 0 && (
              <View
                style={styles.validation}
                testID="pw-validation"
                // The summary appears in response to pressing Next, after focus
                // has already moved on. Without a live region a screen reader
                // never mentions it.
                accessibilityLiveRegion="polite"
                accessibilityRole="alert"
              >
                {Object.entries(snapshot.fieldErrors).map(([key, msg]) => (
                  <Text key={key} style={styles.validationItem}>
                    {key !== "_" && <Text style={styles.validationLabel}>{text.fieldName(key)}: </Text>}
                    {msg}
                  </Text>
                ))}
              </View>
            )}

            {/* Warning messages */}
            {validationDisplay !== "inline" && Object.keys(snapshot.fieldWarnings).length > 0 && (
              <View style={styles.warnings} testID="pw-warnings" accessibilityLiveRegion="polite">
                {Object.entries(snapshot.fieldWarnings).map(([key, msg]) => (
                  <Text key={key} style={styles.warningItem}>
                    {key !== "_" && <Text style={styles.warningLabel}>{text.fieldName(key)}: </Text>}
                    {msg}
                  </Text>
                ))}
              </View>
            )}

            {/* Blocking error — guard returned { allowed: false, reason } */}
            {validationDisplay !== "inline" && showErrors && snapshot.blockingError && (
              <Text
                style={styles.blockingError}
                testID="pw-blocking-error"
                accessibilityLiveRegion="polite"
                accessibilityRole="alert"
              >
                {snapshot.blockingError}
              </Text>
            )}

            {/* Error panel — replaces footer when an async operation has failed */}
            {snapshot.status === "error" && snapshot.error ? (
              (() => {
                const err = snapshot.error!;
                const escalated = err.retryCount >= 2;
                return (
                  <View
                    style={styles.errorPanel}
                    testID="pw-error"
                    accessibilityLiveRegion="assertive"
                    accessibilityRole="alert"
                  >
                    <Text style={styles.errorTitle}>
                      {escalated ? text.errorTitleRepeated : text.errorTitle}
                    </Text>
                    <Text style={styles.errorMessage}>
                      {text.errorMessage(err.phase)}
                      {err.message ? ` ${err.message}` : ""}
                    </Text>
                    <View style={styles.errorActions}>
                      <Pressable
                        style={[styles.btn, styles.btnRetry]}
                        onPress={retry}
                        accessibilityRole="button"
                        accessibilityLabel={text.retry}
                      >
                        <Text style={styles.btnPrimaryText}>{text.retry}</Text>
                      </Pressable>
                    </View>
                  </View>
                );
              })()
            ) : !effectiveHideFooter ? (
              renderFooter ? (
                renderFooter(snapshot, actions)
              ) : asking ? (
                <View
                  key="confirm"
                  style={styles.confirmPanel}
                  testID="pw-confirm"
                  accessibilityLiveRegion="assertive"
                >
                  <Text style={styles.confirmMessage}>{asking.message}</Text>
                  <View style={styles.confirmActions}>
                    <Pressable
                      style={[styles.btn, styles.btnBack]}
                      onPress={() => prompt.answer(false)}
                      accessibilityRole="button"
                      accessibilityLabel={text.keep}
                    >
                      <Text style={styles.btnBackText}>{text.keep}</Text>
                    </Pressable>
                    <Pressable
                      style={[styles.btn, styles.btnRetry, snapshot.pending !== null && styles.btnDisabled]}
                      onPress={() => prompt.answer(true)}
                      disabled={snapshot.pending !== null}
                      accessibilityRole="button"
                      accessibilityLabel={text.discard}
                      accessibilityState={{ disabled: snapshot.pending !== null }}
                    >
                      <Text style={styles.btnPrimaryText}>{text.discard}</Text>
                    </Pressable>
                  </View>
                </View>
              ) : (
                <View style={styles.footer}>
                  <View style={styles.footerLeft}>
                    {isFormMode && !hideCancel && (
                      <Pressable
                        style={[
                          styles.btn,
                          styles.btnCancel,
                          snapshot.pending !== null && styles.btnDisabled,
                        ]}
                        onPress={pressCancel}
                        disabled={snapshot.pending !== null}
                        accessibilityRole="button"
                        accessibilityLabel={text.cancel}
                        accessibilityState={{ disabled: snapshot.pending !== null }}
                      >
                        <Text style={styles.btnCancelText}>{text.cancel}</Text>
                      </Pressable>
                    )}
                    {!isFormMode && !snapshot.isFirstStep && (
                      <Pressable
                        style={[
                          styles.btn,
                          styles.btnBack,
                          (snapshot.pending !== null || !snapshot.canMovePrevious) && styles.btnDisabled,
                        ]}
                        onPress={previous}
                        disabled={snapshot.pending !== null || !snapshot.canMovePrevious}
                        accessibilityRole="button"
                        accessibilityLabel={text.back}
                        accessibilityState={{
                          disabled: snapshot.pending !== null || !snapshot.canMovePrevious,
                        }}
                      >
                        <Text style={styles.btnBackText}>← {text.back}</Text>
                      </Pressable>
                    )}
                  </View>
                  <View style={styles.footerRight}>
                    {!isFormMode && !hideCancel && (
                      <Pressable
                        style={[
                          styles.btn,
                          styles.btnCancel,
                          snapshot.pending !== null && styles.btnDisabled,
                        ]}
                        onPress={pressCancel}
                        disabled={snapshot.pending !== null}
                        accessibilityRole="button"
                        accessibilityLabel={text.cancel}
                        accessibilityState={{ disabled: snapshot.pending !== null }}
                      >
                        <Text style={styles.btnCancelText}>{text.cancel}</Text>
                      </Pressable>
                    )}
                    {/* Next stays pressable when the guard would block: next() marks
                    the step attempted so the validation summary / blocking
                    reason can appear ("punish late"). Same as the other shells. */}
                    <Pressable
                      style={[styles.btn, styles.btnPrimary, snapshot.pending !== null && styles.btnDisabled]}
                      onPress={next}
                      disabled={snapshot.pending !== null}
                      accessibilityRole="button"
                      // While busy the visible text is replaced by a spinner, so the
                      // button needs a label of its own or there is nothing to
                      // announce. `busy` is what makes a screen reader say so.
                      accessibilityLabel={
                        snapshot.pending !== null
                          ? (text.loading ?? text.working)
                          : snapshot.isLastStep && snapshot.nestingLevel === 0
                            ? text.complete
                            : text.next
                      }
                      accessibilityState={{
                        disabled: snapshot.pending !== null,
                        busy: snapshot.pending !== null,
                      }}
                    >
                      {snapshot.pending !== null && text.loading ? (
                        <Text style={styles.btnPrimaryText}>{text.loading}</Text>
                      ) : snapshot.pending !== null ? (
                        <ActivityIndicator size="small" color="#ffffff" />
                      ) : (
                        <Text style={styles.btnPrimaryText}>
                          {snapshot.isLastStep && snapshot.nestingLevel === 0
                            ? text.complete
                            : `${text.next} →`}
                        </Text>
                      )}
                    </Pressable>
                  </View>
                </View>
              )
            ) : null}
          </KeyboardAvoidingView>
        </View>
      </InsideShellContext.Provider>
    </PathContext.Provider>
  );
});

// ---------------------------------------------------------------------------
// Styles
// ---------------------------------------------------------------------------

const styles = StyleSheet.create({
  shell: {
    flex: 1,
    backgroundColor: "#ffffff",
    borderRadius: 12,
    overflow: "hidden",
  },
  keyboardArea: {
    flex: 1,
  },
  emptyState: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    padding: 24,
  },
  emptyText: {
    fontSize: 16,
    color: "#6b7280",
    marginBottom: 16,
  },
  completionPanel: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    padding: 24,
  },
  completionMessage: {
    fontSize: 18,
    fontWeight: "600",
    color: "#1f2937",
    marginBottom: 20,
  },
  header: {
    paddingHorizontal: 20,
    paddingTop: 16,
    paddingBottom: 8,
    borderBottomWidth: 1,
    borderBottomColor: "#f3f4f6",
  },
  stepper: {
    flexDirection: "row",
    gap: 8,
    marginBottom: 6,
  },
  dot: {
    width: 24,
    height: 24,
    borderRadius: 12,
    backgroundColor: "#e5e7eb",
    alignItems: "center",
    justifyContent: "center",
  },
  dotCompleted: {
    backgroundColor: "#10b981",
  },
  dotCurrent: {
    backgroundColor: "#6366f1",
  },
  dotLabel: {
    fontSize: 11,
    fontWeight: "600",
    color: "#ffffff",
  },
  dotLabelUpcoming: {
    color: "#9ca3af",
  },
  stepTitle: {
    fontSize: 13,
    fontWeight: "500",
    color: "#374151",
    marginBottom: 8,
  },
  track: {
    height: 4,
    backgroundColor: "#e5e7eb",
    borderRadius: 2,
    overflow: "hidden",
  },
  trackFill: {
    height: 4,
    backgroundColor: "#6366f1",
    borderRadius: 2,
  },
  body: {
    flex: 1,
  },
  bodyContent: {
    padding: 20,
  },
  validation: {
    marginHorizontal: 20,
    marginBottom: 8,
    padding: 12,
    backgroundColor: "#fef2f2",
    borderRadius: 8,
    borderLeftWidth: 3,
    borderLeftColor: "#ef4444",
  },
  validationItem: {
    fontSize: 13,
    color: "#991b1b",
    marginBottom: 2,
  },
  validationLabel: {
    fontWeight: "600",
  },
  warnings: {
    marginHorizontal: 20,
    marginBottom: 8,
    padding: 12,
    backgroundColor: "#fffbeb",
    borderRadius: 8,
    borderLeftWidth: 3,
    borderLeftColor: "#f59e0b",
  },
  warningItem: {
    fontSize: 13,
    color: "#92400e",
    marginBottom: 2,
  },
  warningLabel: {
    fontWeight: "600",
  },
  footer: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    padding: 16,
    borderTopWidth: 1,
    borderTopColor: "#f3f4f6",
    gap: 8,
  },
  confirmPanel: {
    padding: 16,
    borderTopWidth: 1,
    borderTopColor: "#f3f4f6",
    gap: 12,
  },
  confirmMessage: {
    fontSize: 15,
    fontWeight: "600",
    color: "#1f2937",
  },
  confirmActions: {
    flexDirection: "row",
    justifyContent: "flex-end",
    gap: 8,
  },
  footerLeft: {
    flexDirection: "row",
    gap: 8,
  },
  footerRight: {
    flexDirection: "row",
    gap: 8,
    marginLeft: "auto",
  },
  btn: {
    paddingHorizontal: 16,
    paddingVertical: 10,
    borderRadius: 8,
    alignItems: "center",
    justifyContent: "center",
    minWidth: 80,
  },
  btnDisabled: {
    opacity: 0.5,
  },
  btnPrimary: {
    backgroundColor: "#6366f1",
  },
  btnPrimaryText: {
    color: "#ffffff",
    fontWeight: "600",
    fontSize: 15,
  },
  btnBack: {
    backgroundColor: "#f3f4f6",
  },
  btnBackText: {
    color: "#374151",
    fontWeight: "500",
    fontSize: 15,
  },
  btnCancel: {
    backgroundColor: "transparent",
  },
  btnCancelText: {
    color: "#6b7280",
    fontWeight: "500",
    fontSize: 15,
  },
  blockingError: {
    fontSize: 13,
    color: "#dc2626",
    marginTop: 4,
  },
  btnRetry: {
    backgroundColor: "#dc2626",
  },
  errorPanel: {
    backgroundColor: "#fef2f2",
    borderRadius: 10,
    borderWidth: 1,
    borderColor: "#fecaca",
    padding: 16,
    gap: 8,
  },
  errorTitle: {
    fontSize: 14,
    fontWeight: "600",
    color: "#dc2626",
  },
  errorMessage: {
    fontSize: 13,
    color: "#6b7280",
  },
  errorActions: {
    flexDirection: "row",
    gap: 8,
    marginTop: 4,
  },
});

// ---------------------------------------------------------------------------
// Re-export core types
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
  ShellLabels,
  StepChoice,
  StepStatus,
  ShellLabelsProp,
  StepSummary,
} from "@daltonr/pathwrite-core";
// A value export, like the React adapter — `new PathEngine()` without a second import.
export { PathEngine, confirmThenCancel } from "@daltonr/pathwrite-core";
