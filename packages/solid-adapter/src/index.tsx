import {
  createSignal,
  createMemo,
  untrack,
  onCleanup,
  onMount,
  createContext,
  useContext,
  createEffect,
  on,
  For,
  Show,
  type Component,
  type JSX,
  type Accessor,
} from "solid-js";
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
  /**
   * An externally managed engine — a plain engine or an accessor. With an
   * accessor the hook tracks it, so an engine that arrives later (e.g. from an
   * async `restoreOrStart()`) or is swapped is adopted — the hook
   * re-subscribes and re-seeds its snapshot from the new engine.
   */
  engine?: PathEngine<TData> | Accessor<PathEngine<TData> | undefined>;
  /** Called for every engine event (stateChanged, completed, cancelled, resumed). */
  onEvent?: (event: PathEvent<TData>) => void;
}

export interface UsePathReturn<TData extends PathData = PathData> {
  /**
   * Reactive snapshot accessor. Call `snapshot()` to read the current value.
   * Automatically tracked as a reactive dependency when read inside JSX or effects.
   */
  snapshot: Accessor<PathSnapshot<TData> | null>;
  /** Start (or restart) a path. */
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
  /** Jump directly to a step by ID. Calls onLeave / onEnter but bypasses guards and shouldSkip. Pass `{ validateOnLeave: true }` to mark the departing step as attempted before navigating. */
  goToStep: (stepId: string, options?: { validateOnLeave?: boolean }) => Promise<void>;
  /** Jump directly to a step by ID, checking the current step's canMoveNext (forward) or canMovePrevious (backward) guard first. Navigation is blocked if the guard returns false. */
  goToStepChecked: (stepId: string, options?: { validateOnLeave?: boolean }) => Promise<void>;
  /** Update a single data value; triggers re-renders via stateChanged. When `TData` is specified, `key` and `value` are type-checked against your data shape. */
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
  /** Re-issues the navigation that set `snapshot().error`, from the start (guards and hooks run again). Increments `retryCount` on repeated failure. No-op when there is no pending error. */
  retry: () => Promise<void>;
  /** Pauses the path with intent to return. Emits `suspended`. All state is preserved. */
  suspend: () => Promise<void>;
  /** Trigger inline validation on all steps without navigating. Sets `snapshot().hasValidated`. */
  validate: () => void;
}

// ---------------------------------------------------------------------------
// usePath composable
// ---------------------------------------------------------------------------

export function usePath<TData extends PathData = PathData>(
  options?: UsePathOptions<TData>
): UsePathReturn<TData> {
  let ownEngine: PathEngine<TData> | null = null;
  const resolveEngine = (): PathEngine<TData> => {
    const external = typeof options?.engine === "function" ? options.engine() : options?.engine;
    return external ?? (ownEngine ??= new PathEngine<TData>());
  };
  let engine = resolveEngine();

  const [snapshot, setSnapshot] = createSignal<PathSnapshot<TData> | null>(
    engine.snapshot(),
    // always notify — PathEngine produces new snapshot objects on every event
    { equals: false }
  );

  const onEngineEvent = (event: PathEvent<TData>): void => {
    // Every event updates the snapshot: one that carries a snapshot (stateChanged,
    // resumed) is the engine's committed state, so it is used as is; for any
    // other event, now or added later, the engine is re-read. No event is ever
    // skipped. (Re-reading on every event would re-run the step's guards and
    // fieldErrors for nothing.)
    setSnapshot("snapshot" in event ? event.snapshot : engine.snapshot());
    options?.onEvent?.(event);
  };
  let unsubscribe = engine.subscribe(onEngineEvent);

  // Adopt a late or swapped engine: re-subscribe and re-seed the snapshot.
  createEffect(
    on(
      resolveEngine,
      (next) => {
        if (next === engine) return;
        unsubscribe();
        engine = next;
        setSnapshot(engine.snapshot());
        unsubscribe = engine.subscribe(onEngineEvent);
      },
      { defer: true }
    )
  );

  onCleanup(() => unsubscribe());

  const start = (path: PathDefinition<TData>, initialData: Partial<TData> = {}): Promise<void> =>
    engine.start(path, initialData);

  const startSubPath = (
    path: PathDefinition,
    initialData: PathData = {},
    meta?: Record<string, unknown>
  ): Promise<void> => engine.startSubPath(path, initialData, meta);

  const next = (): Promise<void> => engine.next();
  const previous = (): Promise<void> => engine.previous();
  const cancel = (): Promise<void> => engine.cancel();
  const goToStep = (stepId: string, options?: { validateOnLeave?: boolean }): Promise<void> =>
    engine.goToStep(stepId, options);
  const goToStepChecked = (stepId: string, options?: { validateOnLeave?: boolean }): Promise<void> =>
    engine.goToStepChecked(stepId, options);

  const setData = <K extends string & keyof TData>(key: K, value: TData[K]): Promise<void> =>
    engine.setData(key, value);

  const resetStep = (): Promise<void> => engine.resetStep();
  const restart = (): Promise<void> => engine.restart();
  const retry = (): Promise<void> => engine.retry();
  const suspend = (): Promise<void> => engine.suspend();
  const validate = (): void => engine.validate();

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
// Context — provide / useContext
// ---------------------------------------------------------------------------

interface PathContextValue {
  path: UsePathReturn;
  services: unknown;
  /** Whether to show errors now; see `usePathContext().showErrors`. */
  showErrors: Accessor<boolean>;
}

const PathContext = createContext<PathContextValue | undefined>(undefined);

/**
 * Access the nearest `PathShell`'s path instance and optional services object.
 * Throws if used outside of a PathShell component.
 *
 * Both generics are type-level assertions, not runtime guarantees:
 * - `TData` narrows `snapshot().data`
 * - `TServices` types the `services` value — must match what was passed to `PathShell`
 *
 * `showErrors()` says whether to show `fieldErrors` now: true once the user has
 * attempted Next, after `validate()`, or while the shell's `validateWhen` prop
 * is true. Read it rather than `snapshot().hasAttemptedNext`, so a nested
 * shell's steps honour `validateWhen`.
 *
 * `services` follows the shell's prop, so read it where you use it
 * (`path.services`). Destructuring takes the value it has at that moment.
 */
export function usePathContext<TData extends PathData = PathData, TServices = unknown>(): Omit<
  UsePathReturn<TData>,
  "snapshot"
> & { snapshot: Accessor<PathSnapshot<TData>>; services: TServices; showErrors: Accessor<boolean> } {
  const ctx = useContext(PathContext);
  if (!ctx) {
    throw new Error("usePathContext must be used within a PathShell component.");
  }
  return {
    ...(ctx.path as unknown as Omit<UsePathReturn<TData>, "snapshot"> & {
      snapshot: Accessor<PathSnapshot<TData>>;
    }),
    get services() {
      return ctx.services as TServices;
    },
    showErrors: ctx.showErrors,
  };
}

// ---------------------------------------------------------------------------
// Default UI — PathShell
// ---------------------------------------------------------------------------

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
  /** The path to run. The shell is not typed over the path's data, so a definition of any data type is accepted. */
  path: PathDefinition;
  /**
   * An externally-managed engine — for example, the engine returned by
   * `restoreOrStart()` from `@daltonr/pathwrite-store`. When supplied, `PathShell` will skip its own
   * `start()` call and drive the UI from the provided engine instead.
   */
  engine?: PathEngine;
  initialData?: PathData;
  /**
   * When set, this shell automatically saves its state into the nearest outer `PathShell`'s
   * data under this key on every change, and restores from that stored state on remount.
   * No-op when used on a top-level shell with no outer `PathShell` ancestor.
   *
   * The stored value is `{ data, serializedState }` (`RestoreKeyValue`): the inner path's
   * data, for the outer path to read, and the inner engine's `exportState()`, which a
   * remount restores from. When there is no usable stored state (none yet, a value written
   * before 0.13, or a path definition the state no longer fits), the shell starts its path
   * afresh from `initialData`.
   */
  restoreKey?: string;
  autoStart?: boolean;
  /**
   * Step render functions keyed `"pathId:stepId"`, for every step the shell
   * can show, including sub-path steps. For a StepChoice, `stepId` is the
   * selected inner step's id (`formId`).
   * ```tsx
   * // myPath.id === "signup"
   * <PathShell path={myPath} steps={{
   *   "signup:details": (snap) => <DetailsStep snapshot={snap} />,
   *   "signup:review": (snap) => <ReviewStep snapshot={snap} />,
   * }} />
   * ```
   * Each function is called once when its step becomes current, and the
   * component it returns lives until the path moves to a different step —
   * engine events that leave the step unchanged (`setData`, `validate`,
   * guard / hook status changes) do not re-create it, so inputs keep their
   * DOM node, focus and local state. The `snapshot` argument is live: its
   * properties read the current snapshot reactively, so
   * `createMemo(() => props.snapshot.data)` stays up to date. Reading
   * `usePathContext().snapshot()` inside the step works the same way.
   */
  steps?: Record<string, (snapshot: PathSnapshot) => ReturnType<Component>>;
  onComplete?: (data: PathData) => void;
  onCancel?: (data: PathData) => void;
  onEvent?: (event: PathEvent) => void;
  renderHeader?: (snapshot: PathSnapshot) => ReturnType<Component>;
  renderFooter?: (snapshot: PathSnapshot, actions: PathShellActions) => ReturnType<Component>;
  backLabel?: string;
  nextLabel?: string;
  completeLabel?: string;
  loadingLabel?: string;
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
  hideCancel?: boolean;
  hideProgress?: boolean;
  /** If true, hide the footer (navigation buttons). The error panel is still shown on async failure regardless of this prop. */
  hideFooter?: boolean;
  /**
   * Shell layout mode:
   * - `"auto"` (default): Uses "form" for single-step top-level paths, "wizard" otherwise.
   * - `"wizard"`: Progress header + Back button on left, Cancel and Submit together on right.
   * - `"form"`: Progress header + Cancel on left, Submit alone on right. Back button never shown.
   * - `"tabs"`: No progress header, no footer. Use for tabbed interfaces with a custom tab bar inside the step body.
   */
  layout?: "wizard" | "form" | "auto" | "tabs";
  /**
   * Controls whether the shell renders its auto-generated field-error summary box.
   * - `"summary"` (default): Shell renders the labeled error list below the step body.
   * - `"inline"`: Suppress the summary — handle errors inside the step component instead.
   * - `"both"`: Render the shell summary AND whatever the step renders.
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
   */
  services?: object | null;
  /** While true, the shell and its steps show errors (`usePathContext().showErrors()`) before the user attempts Next. Useful when this shell is nested inside a step of an outer shell: bind to the outer snapshot's `hasAttemptedNext`. It does not touch the engine. */
  validateWhen?: boolean;
  class?: string;
  /**
   * Content rendered when `snapshot.status === "completed"` (i.e. after the path
   * finishes with `completionBehaviour: "stayOnFinal"`). Defaults to a simple
   * "All done." panel with a Restart button.
   */
  completionContent?: (snapshot: PathSnapshot) => JSX.Element;
}

export const PathShell: Component<PathShellProps> = (props) => {
  // Read outer PathShell context BEFORE providing our own.
  const outerCtx = useContext(PathContext);

  // When remounting under restoreKey, rebuild the inner engine from the state the
  // previous instance exported, instead of starting the path and jumping to the
  // step (which re-ran onEnter/onLeave and lost attempted / visited state).
  const restoredEngine: PathEngine | null = (() => {
    if (props.engine || !props.restoreKey || !outerCtx) return null;
    const stored = outerCtx.path.snapshot()?.data[props.restoreKey] as
      { serializedState?: SerializedPathState } | undefined;
    if (!stored || typeof stored !== "object" || !stored.serializedState) return null;
    try {
      return PathEngine.fromState(stored.serializedState, { [props.path.id]: props.path });
    } catch {
      return null; // unusable state (e.g. the path definition changed): start fresh below
    }
  })();
  // The shell's own engine is created once; an `engine` prop — present at
  // mount or arriving later — always takes precedence and is adopted by usePath.
  const ownEngine = restoredEngine ?? new PathEngine();
  const currentEngine = (): PathEngine => props.engine ?? ownEngine;

  const pathReturn = usePath({
    engine: currentEngine,
    onEvent(event) {
      props.onEvent?.(event);
      if (event.type === "completed") props.onComplete?.(event.data as PathData);
      if (event.type === "cancelled") props.onCancel?.(event.data as PathData);
      if (props.restoreKey && outerCtx && event.type === "stateChanged") {
        const serializedState = currentEngine().exportState();
        if (serializedState) {
          void outerCtx.path.setData(props.restoreKey, {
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

  onMount(() => {
    if (props.autoStart !== false && !props.engine && !restoredEngine) {
      // Nothing usable under restoreKey (none stored, or a definition the
      // stored state no longer fits): start fresh.
      void start(props.path, props.initialData ?? {});
    }
  });

  // Errors show once the user has attempted Next, after validate(), or while
  // validateWhen is true.
  const showErrors = () => {
    const s = snapshot();
    return !!props.validateWhen || (!!s && (s.hasAttemptedNext || s.hasValidated));
  };

  const contextValue: PathContextValue = {
    path: pathReturn,
    get services() {
      return props.services ?? null;
    },
    showErrors,
  };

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

  // The question shown in place of the footer when Cancel needs confirming.
  const [question, setQuestion] = createSignal<CancelQuestion | null>(null);
  const prompt = createCancelPrompt(setQuestion);
  createEffect(() => prompt.update(snapshot()));
  onCleanup(() => prompt.answer(false));
  const asking = createMemo(() => {
    const q = question();
    return cancelQuestionApplies(q, snapshot()) ? q : null;
  });
  // The app's own cancels stay direct; only the shell's Cancel buttons ask.
  const pressCancel = () => void confirmThenCancel(currentEngine(), props.confirm ?? prompt.ask);
  // After Keep, focus goes back to the Cancel button that asked.
  let cancelButton: HTMLButtonElement | undefined;
  const keep = () => {
    prompt.answer(false);
    cancelButton?.focus();
  };

  // Convenience — non-null snapshot, only valid inside <Show when={snapshot()}>
  const snap = () => snapshot()!;

  const shellClass = () => {
    const base = "pw-shell";
    const layout = props.progressLayout;
    const mod = layout && layout !== "merged" ? ` pw-shell--progress-${layout}` : "";
    return props.class ? `${base}${mod} ${props.class}` : `${base}${mod}`;
  };

  const effectiveHideProgress = () => props.hideProgress || props.layout === "tabs";
  const effectiveHideFooter = () => props.hideFooter || props.layout === "tabs";
  const showRoot = () =>
    !effectiveHideProgress() && !!snap().rootProgress && props.progressLayout !== "activeOnly";
  // A custom header is the consumer's decision: show it whenever progress is
  // not hidden, even for a single-step path. Only the *default* header hides
  // for one step (same rule as the React / Vue shells).
  const showActive = () =>
    !effectiveHideProgress() &&
    (props.renderHeader
      ? true
      : (snap().stepCount > 1 || snap().nestingLevel > 0) && props.progressLayout !== "rootOnly");

  // The step render function must only run when the *step* changes. The
  // snapshot signal is `{ equals: false }` (a new object on every engine
  // event), so reading it in a tracked render position would tear the step
  // component down and re-create it on every setData — losing the input's
  // DOM node and focus on each keystroke. Key the rendered content on the
  // step's identity and create it untracked; live state reaches the step
  // through the reactive snapshot proxy below or `usePathContext()`.
  // The key of `props.steps` that renders the current step: `pathId:stepId`,
  // where a StepChoice contributes its selected inner step's id (`formId`).
  const stepKey = createMemo<string | null>(() => {
    const s = snapshot();
    return s ? `${s.pathId}:${s.formId ?? s.stepId}` : null;
  });
  // The nesting level is part of the identity: a sub-path launching another
  // instance of its own path shows the same key at a deeper level.
  const stepIdentity = createMemo<string | null>(() => {
    const key = stepKey();
    return key === null ? null : `${snapshot()!.nestingLevel}:${key}`;
  });

  // A snapshot whose property reads go through the signal, so a step that
  // received it as a prop (`(snap) => <Step snapshot={snap} />`) sees the
  // current values reactively even though the step itself is created once.
  const liveSnapshot = new Proxy({} as PathSnapshot, {
    get: (_target, key) => (snapshot() as unknown as Record<PropertyKey, unknown> | null)?.[key],
    has: (_target, key) => {
      const s = snapshot();
      return s ? key in s : false;
    },
    ownKeys: () => {
      const s = snapshot();
      return s ? Reflect.ownKeys(s) : [];
    },
    getOwnPropertyDescriptor: (_target, key) => {
      const s = snapshot();
      const d = s ? Object.getOwnPropertyDescriptor(s, key) : undefined;
      return d ? { ...d, configurable: true } : undefined;
    },
  });

  // Rendered inside <PathContext.Provider>, so the memo (and the step it
  // creates) is owned by the provider and `usePathContext()` resolves.
  const StepContent: Component = () => {
    const content = createMemo(() => {
      if (stepIdentity() === null) return null;
      const render = props.steps?.[untrack(stepKey)!];
      return render ? untrack(() => render(liveSnapshot)) : null;
    });
    return <>{content()}</>;
  };

  const showValidation = () =>
    props.validationDisplay !== "inline" && showErrors() && Object.keys(snap().fieldErrors).length > 0;

  const showWarnings = () =>
    props.validationDisplay !== "inline" && Object.keys(snap().fieldWarnings).length > 0;

  const showBlockingError = () =>
    props.validationDisplay !== "inline" && showErrors() && !!snap().blockingError;

  const resolvedFooterLayout = () => {
    const fl = props.layout ?? "auto";
    if (fl !== "auto" && fl !== "tabs") return fl;
    return snap().stepCount === 1 && snap().nestingLevel === 0 ? "form" : "wizard";
  };

  return (
    <PathContext.Provider value={contextValue}>
      <Show
        when={snapshot()}
        fallback={
          <div class="pw-shell">
            <div class="pw-shell__empty">
              <p>No active path.</p>
              <Show when={props.autoStart === false}>
                <button
                  type="button"
                  class="pw-shell__start-btn"
                  onClick={() => start(props.path, props.initialData ?? {})}
                >
                  Start
                </button>
              </Show>
            </div>
          </div>
        }
      >
        <div class={shellClass()}>
          {/* Root progress — persistent top-level bar visible during sub-paths */}
          <Show when={showRoot()}>
            <SolidRootProgress root={snap().rootProgress!} />
          </Show>
          {/* Header — progress (active path) */}
          <Show when={showActive()}>
            {props.renderHeader ? props.renderHeader(snap()) : <SolidHeader snapshot={snap()} />}
          </Show>
          {/* Completion panel — shown when path finishes with stayOnFinal */}
          <Show when={snap().status === "completed"}>
            <div class="pw-shell__body">
              {props.completionContent ? (
                props.completionContent(snap())
              ) : (
                <div class="pw-shell__completion">
                  <p class="pw-shell__completion-message">All done.</p>
                  <button type="button" class="pw-shell__completion-restart" onClick={() => restart()}>
                    Start over
                  </button>
                </div>
              )}
            </div>
          </Show>
          {/* Body — step content (hidden when completed) */}
          <Show when={snap().status !== "completed"}>
            <div class="pw-shell__body">
              <StepContent />
            </div>
            {/* Validation messages */}
            <Show when={showValidation()}>
              <div role="alert">
                <ul class="pw-shell__validation">
                  {/* By key, not by entry: entries are new objects each time, so every
                      message would be re-created, and read out again, as the user types. */}
                  <For each={Object.keys(snap().fieldErrors)}>
                    {(key) => (
                      <li class="pw-shell__validation-item">
                        <Show when={key !== "_"}>
                          <span class="pw-shell__validation-label">{formatFieldKey(key)}</span>
                        </Show>
                        {snap().fieldErrors[key]}
                      </li>
                    )}
                  </For>
                </ul>
              </div>
            </Show>
            {/* Warning messages — non-blocking, shown immediately.
                A polite live region is only read out if it was there before its content,
                so it is always present. Out of the flow while empty, to take no gap. */}
            <Show when={props.validationDisplay !== "inline"}>
              <div role="status" style={{ position: showWarnings() ? undefined : "absolute" }}>
                <Show when={showWarnings()}>
                  <ul class="pw-shell__warnings">
                    <For each={Object.keys(snap().fieldWarnings)}>
                      {(key) => (
                        <li class="pw-shell__warnings-item">
                          <Show when={key !== "_"}>
                            <span class="pw-shell__warnings-label">{formatFieldKey(key)}</span>
                          </Show>
                          {snap().fieldWarnings[key]}
                        </li>
                      )}
                    </For>
                  </ul>
                </Show>
              </div>
            </Show>
            {/* Blocking error */}
            <Show when={showBlockingError()}>
              <p class="pw-shell__blocking-error" role="alert">
                {snap().blockingError}
              </p>
            </Show>
            {/* Error panel or footer */}
            <Show
              when={snap().status === "error" && snap().error}
              fallback={
                <Show when={!effectiveHideFooter()}>
                  {props.renderFooter ? (
                    props.renderFooter(snap(), actions)
                  ) : (
                    <Show
                      when={asking()}
                      fallback={
                        <SolidFooter
                          snapshot={snap()}
                          actions={actions}
                          backLabel={props.backLabel ?? "Previous"}
                          nextLabel={props.nextLabel ?? "Next"}
                          completeLabel={props.completeLabel ?? "Complete"}
                          loadingLabel={props.loadingLabel}
                          cancelLabel={props.cancelLabel ?? "Cancel"}
                          hideCancel={props.hideCancel ?? false}
                          layout={resolvedFooterLayout()}
                          onCancel={pressCancel}
                          cancelRef={(el) => (cancelButton = el)}
                        />
                      }
                    >
                      <SolidConfirmPanel
                        message={asking()!.message}
                        busy={snap().pending !== null}
                        keepLabel={props.keepLabel ?? "Keep"}
                        discardLabel={props.discardLabel ?? "Discard"}
                        onKeep={keep}
                        onDiscard={() => prompt.answer(true)}
                      />
                    </Show>
                  )}
                </Show>
              }
            >
              <SolidErrorPanel snapshot={snap()} actions={actions} />
            </Show>
          </Show>
          {/* end status !== completed */}
        </div>
      </Show>
    </PathContext.Provider>
  );
};

// ---------------------------------------------------------------------------
// Root progress
// ---------------------------------------------------------------------------

function SolidRootProgress(props: { root: RootProgress }) {
  return (
    <div class="pw-shell__root-progress">
      <div class="pw-shell__steps" role="list">
        <For each={props.root.steps}>
          {(step, i) => (
            <div
              class={`pw-shell__step pw-shell__step--${step.status}`}
              role="listitem"
              aria-current={step.status === "current" ? "step" : undefined}
            >
              <span class="pw-shell__step-dot">{step.status === "completed" ? "✓" : String(i() + 1)}</span>
              <span class="pw-shell__step-label">{step.title ?? step.id}</span>
            </div>
          )}
        </For>
      </div>
      <div class="pw-shell__track">
        <div class="pw-shell__track-fill" style={{ width: `${props.root.progress * 100}%` }} />
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Default header (progress indicator)
// ---------------------------------------------------------------------------

function SolidHeader(props: { snapshot: PathSnapshot }) {
  return (
    <div class="pw-shell__header">
      <div class="pw-shell__steps" role="list">
        <For each={props.snapshot.steps}>
          {(step, i) => (
            <div
              class={`pw-shell__step pw-shell__step--${step.status}`}
              role="listitem"
              aria-current={step.status === "current" ? "step" : undefined}
            >
              <span class="pw-shell__step-dot">{step.status === "completed" ? "✓" : String(i() + 1)}</span>
              <span class="pw-shell__step-label">{step.title ?? step.id}</span>
            </div>
          )}
        </For>
      </div>
      <div class="pw-shell__track">
        <div class="pw-shell__track-fill" style={{ width: `${props.snapshot.progress * 100}%` }} />
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Error panel
// ---------------------------------------------------------------------------

function SolidErrorPanel(props: { snapshot: PathSnapshot; actions: PathShellActions }) {
  const error = () => props.snapshot.error!;
  const escalated = () => error().retryCount >= 2;
  const title = () => (escalated() ? "Still having trouble." : "Something went wrong.");
  const phaseMsg = () => errorPhaseMessage(error().phase);

  return (
    <div class="pw-shell__error" role="alert">
      <div class="pw-shell__error-title">{title()}</div>
      <div class="pw-shell__error-message">
        {phaseMsg()}
        {error().message ? ` ${error().message}` : ""}
      </div>
      <div class="pw-shell__error-actions">
        <Show when={!escalated()}>
          <button type="button" class="pw-shell__btn pw-shell__btn--retry" onClick={props.actions.retry}>
            Try again
          </button>
        </Show>
        <Show when={props.snapshot.hasPersistence}>
          <button
            type="button"
            class={`pw-shell__btn ${escalated() ? "pw-shell__btn--retry" : "pw-shell__btn--suspend"}`}
            onClick={props.actions.suspend}
          >
            Save and come back later
          </button>
        </Show>
        <Show when={escalated() && !props.snapshot.hasPersistence}>
          <button type="button" class="pw-shell__btn pw-shell__btn--retry" onClick={props.actions.retry}>
            Try again
          </button>
        </Show>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Default confirm panel — asks a path's confirmCancel question
// ---------------------------------------------------------------------------

function SolidConfirmPanel(props: {
  message: string;
  busy: boolean;
  keepLabel: string;
  discardLabel: string;
  onKeep: () => void;
  onDiscard: () => void;
}) {
  return (
    <div
      class="pw-shell__confirm"
      role="group"
      aria-label={props.message}
      // on:, not onKeyDown: Solid delegates that to the document, which is too
      // late to stop Escape from also closing a dialog around the shell.
      on:keydown={(e: KeyboardEvent) => {
        if (e.key !== "Escape") return;
        e.preventDefault();
        e.stopPropagation();
        props.onKeep();
      }}
    >
      <p class="pw-shell__confirm-message">{props.message}</p>
      <div class="pw-shell__confirm-actions">
        <button
          type="button"
          // Focus moves to Keep, the harmless choice, when the panel appears.
          ref={(el) => onMount(() => el.focus())}
          class="pw-shell__btn pw-shell__btn--keep"
          onClick={() => props.onKeep()}
        >
          {props.keepLabel}
        </button>
        <button
          type="button"
          class="pw-shell__btn pw-shell__btn--discard"
          disabled={props.busy}
          onClick={() => props.onDiscard()}
        >
          {props.discardLabel}
        </button>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Default footer (navigation buttons)
// ---------------------------------------------------------------------------

function SolidFooter(props: {
  snapshot: PathSnapshot;
  actions: PathShellActions;
  backLabel: string;
  nextLabel: string;
  completeLabel: string;
  loadingLabel?: string;
  cancelLabel: string;
  hideCancel: boolean;
  layout: "wizard" | "form";
  onCancel: () => void;
  cancelRef: (el: HTMLButtonElement) => void;
}) {
  const isFormMode = () => props.layout === "form";
  const isLoading = () => props.snapshot.pending !== null;
  const submitLabel = () =>
    isLoading() && props.loadingLabel
      ? props.loadingLabel
      : props.snapshot.isLastStep
        ? props.completeLabel
        : props.nextLabel;

  return (
    <div class="pw-shell__footer">
      <div class="pw-shell__footer-left">
        {/* Form mode: Cancel on the left */}
        <Show when={isFormMode() && !props.hideCancel}>
          <button
            type="button"
            class="pw-shell__btn pw-shell__btn--cancel"
            disabled={isLoading()}
            ref={(el) => props.cancelRef(el)}
            onClick={() => props.onCancel()}
          >
            {props.cancelLabel}
          </button>
        </Show>
        {/* Wizard mode: Back on the left */}
        <Show when={!isFormMode() && !props.snapshot.isFirstStep}>
          <button
            type="button"
            class="pw-shell__btn pw-shell__btn--back"
            disabled={isLoading() || !props.snapshot.canMovePrevious}
            onClick={props.actions.previous}
          >
            {props.backLabel}
          </button>
        </Show>
      </div>
      <div class="pw-shell__footer-right">
        {/* Wizard mode: Cancel on the right */}
        <Show when={!isFormMode() && !props.hideCancel}>
          <button
            type="button"
            class="pw-shell__btn pw-shell__btn--cancel"
            disabled={isLoading()}
            ref={(el) => props.cancelRef(el)}
            onClick={() => props.onCancel()}
          >
            {props.cancelLabel}
          </button>
        </Show>
        {/* Both modes: Submit on the right */}
        <button
          type="button"
          class={`pw-shell__btn pw-shell__btn--next${isLoading() ? " pw-shell__btn--loading" : ""}`}
          disabled={isLoading()}
          onClick={props.actions.next}
        >
          {submitLabel()}
        </button>
      </div>
    </div>
  );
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
  StepStatus,
  PathStep,
  PathStepContext,
  ProgressLayout,
  RootProgress,
  SerializedPathState,
  RestoreKeyValue,
} from "@daltonr/pathwrite-core";

export { PathEngine, confirmThenCancel } from "@daltonr/pathwrite-core";
