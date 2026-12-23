import {
  nextTick,
  onBeforeUnmount,
  ref,
  shallowRef,
  computed,
  readonly,
  toRaw,
  toValue,
  onScopeDispose,
  defineComponent,
  h,
  onMounted,
  watch,
  provide,
  inject,
  type Ref,
  type DeepReadonly,
  type MaybeRefOrGetter,
  type PropType,
  type InjectionKey,
  type VNode,
} from "vue";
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
   * An externally managed engine. May be a plain engine, a ref, or a getter:
   * the hook watches it, so an engine that arrives later (e.g. from an async
   * `restoreOrStart()`) or is swapped is adopted — the hook re-subscribes and
   * re-seeds its snapshot from the new engine.
   */
  engine?: MaybeRefOrGetter<PathEngine<TData> | undefined>;
  /** Called for every engine event (stateChanged, completed, cancelled, resumed). */
  onEvent?: (event: PathEvent<TData>) => void;
}

export interface UsePathReturn<TData extends PathData = PathData> {
  /** Current path snapshot, or `null` when no path is active. Reactive — triggers Vue re-renders on change. */
  snapshot: DeepReadonly<Ref<PathSnapshot<TData> | null>>;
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
  /** Re-issues the navigation that set `snapshot.error`, from the start (guards and hooks run again). Increments `retryCount` on repeated failure. No-op when there is no pending error. */
  retry: () => Promise<void>;
  /** Pauses the path with intent to return. Emits `suspended`. All state is preserved. */
  suspend: () => Promise<void>;
  /** Trigger inline validation on all steps without navigating. Sets `snapshot.hasValidated`. */
  validate: () => void;
}

// ---------------------------------------------------------------------------
// usePath composable
// ---------------------------------------------------------------------------

export function usePath<TData extends PathData = PathData>(
  options?: UsePathOptions<TData>
): UsePathReturn<TData> {
  // toRaw() strips any Vue reactive proxy the caller may have accidentally applied
  // (e.g. ref(engine) instead of shallowRef(engine)). An engine called
  // through one works, but Vue wraps everything it returns: snapshots and the
  // path's data would come back as proxies.
  let ownEngine: PathEngine<TData> | null = null;
  const resolveEngine = (): PathEngine<TData> => {
    const external = toValue(options?.engine);
    return external ? toRaw(external) : (ownEngine ??= new PathEngine<TData>());
  };
  let engine = resolveEngine();

  // Seed immediately from existing engine state — essential when restoring a
  // persisted path (the engine is already started before usePath is called).
  const _snapshot = shallowRef<PathSnapshot<TData> | null>(engine.snapshot());

  const onEngineEvent = (event: PathEvent<TData>): void => {
    // Every event updates the snapshot: one that carries a snapshot (stateChanged,
    // resumed) is the engine's committed state, so it is used as is; for any
    // other event, now or added later, the engine is re-read. No event is ever
    // skipped. (Re-reading on every event would re-run the step's guards and
    // fieldErrors for nothing.)
    _snapshot.value = "snapshot" in event ? event.snapshot : engine.snapshot();
    options?.onEvent?.(event);
  };
  let unsubscribe = engine.subscribe(onEngineEvent);

  // Adopt a late or swapped engine: re-subscribe and re-seed the snapshot.
  watch(resolveEngine, (next) => {
    if (next === engine) return;
    unsubscribe();
    engine = next;
    _snapshot.value = engine.snapshot();
    unsubscribe = engine.subscribe(onEngineEvent);
  });

  onScopeDispose(() => unsubscribe());

  const snapshot = readonly(_snapshot) as DeepReadonly<Ref<PathSnapshot<TData> | null>>;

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
// Context — provide / inject
// ---------------------------------------------------------------------------

interface PathContextValue {
  path: UsePathReturn;
  services: unknown;
  /** Whether to show errors now; see `usePathContext().showErrors`. */
  showErrors: Readonly<Ref<boolean>>;
}

/** Injection key used by PathShell and usePathContext. */
const PathInjectionKey: InjectionKey<PathContextValue> = Symbol("PathContext");

/**
 * Access the nearest `PathShell`'s path instance and optional services object via Vue `inject`.
 * Throws if used outside of a PathShell component.
 *
 * Both generics are type-level assertions, not runtime guarantees:
 * - `TData` narrows `snapshot.data`
 * - `TServices` types the `services` value — must match what was passed to `PathShell`
 *
 * `showErrors` says whether to show `fieldErrors` now: true once the user has
 * attempted Next, after `validate()`, or while the shell's `validateWhen` prop
 * is true. Read it rather than `snapshot.hasAttemptedNext`, so a nested shell's
 * steps honour `validateWhen`.
 *
 * `services` follows the shell's prop, so read it where you use it
 * (`path.services`). Destructuring takes the value it has at that moment.
 */
export function usePathContext<TData extends PathData = PathData, TServices = unknown>(): Omit<
  UsePathReturn<TData>,
  "snapshot"
> & {
  snapshot: DeepReadonly<Ref<PathSnapshot<TData>>>;
  services: TServices;
  showErrors: Readonly<Ref<boolean>>;
} {
  const ctx = inject(PathInjectionKey, null);
  if (ctx === null) {
    throw new Error("usePathContext must be used within a PathShell component.");
  }
  return {
    ...(ctx.path as unknown as Omit<UsePathReturn<TData>, "snapshot"> & {
      snapshot: DeepReadonly<Ref<PathSnapshot<TData>>>;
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
  /** Restart the root path with the `initialData` it was started with. */
  restart: () => Promise<void>;
  /** Re-issue the navigation that set `snapshot.error`, from the start (guards and hooks run again). */
  retry: () => Promise<void>;
  /** Pause with intent to return, preserving all state. Emits `suspended`. */
  suspend: () => Promise<void>;
}

/**
 * `<PathShell>` — default UI shell that renders a progress indicator,
 * step content, and navigation buttons. Step content is provided via
 * **named slots** called `pathId:stepId` — for a StepChoice, the selected
 * inner step's id (`formId`).
 *
 * ```vue
 * <!-- myPath.id === "signup" -->
 * <PathShell :path="myPath" :initial-data="{ name: '' }" @complete="handleDone">
 *   <template #signup:details><DetailsForm /></template>
 *   <template #signup:review><ReviewPanel /></template>
 * </PathShell>
 * ```
 */
export const PathShell = defineComponent({
  name: "PathShell",
  props: {
    path: { type: Object as PropType<PathDefinition>, required: true },
    /**
     * An externally-managed engine — for example, the engine returned by
     * `restoreOrStart()` from `@daltonr/pathwrite-store`. When supplied, `PathShell` will skip its own
     * `start()` call and drive the UI from the provided engine instead.
     */
    engine: { type: Object as PropType<PathEngine>, default: undefined },
    initialData: { type: Object as PropType<PathData>, default: () => ({}) },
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
    restoreKey: { type: String, default: undefined },
    autoStart: { type: Boolean, default: true },
    backLabel: { type: String, default: "Previous" },
    nextLabel: { type: String, default: "Next" },
    completeLabel: { type: String, default: "Complete" },
    loadingLabel: { type: String, default: undefined },
    cancelLabel: { type: String, default: "Cancel" },
    /**
     * How to ask before the Cancel button cancels a path that has a
     * `confirmCancel` question. Only `true` cancels. By default the shell asks
     * in a panel in place of its footer; supply this to use a dialog of your
     * own. Not used for a `cancel` you call yourself.
     */
    confirm: {
      type: Function as PropType<(message: string, snapshot: PathSnapshot) => boolean | Promise<boolean>>,
      default: undefined,
    },
    /** Label for the button that keeps the path, in the panel that asks a `confirmCancel` question. Defaults to "Keep". */
    keepLabel: { type: String, default: "Keep" },
    /** Label for the button that cancels the path, in the same panel. Defaults to "Discard". */
    discardLabel: { type: String, default: "Discard" },
    hideCancel: { type: Boolean, default: false },
    hideProgress: { type: Boolean, default: false },
    /** If true, hide the footer (navigation buttons). The error panel is still shown on async failure regardless of this prop. */
    hideFooter: { type: Boolean, default: false },
    /**
     * Shell layout mode:
     * - "auto" (default): Uses "form" for single-step top-level paths, "wizard" otherwise.
     * - "wizard": Progress header + Back button on left, Cancel and Submit together on right.
     * - "form": Progress header + Cancel on left, Submit alone on right. Back button never shown.
     * - "tabs": No progress header, no footer. Use for tabbed interfaces with a custom tab bar inside the step body.
     */
    layout: { type: String as PropType<"wizard" | "form" | "auto" | "tabs">, default: "auto" },
    /**
     * Controls whether the shell renders its auto-generated field-error summary box.
     * - `"summary"` (default): Shell renders the labeled error list below the step body.
     * - `"inline"`: Suppress the summary — handle errors inside the step template instead.
     * - `"both"`: Render the shell summary AND whatever the step template renders.
     */
    validationDisplay: { type: String as PropType<"summary" | "inline" | "both">, default: "summary" },
    /**
     * Controls how progress bars are arranged when a sub-path is active.
     * - "merged" (default): Root and sub-path bars in one card.
     * - "split": Root and sub-path bars as separate cards.
     * - "rootOnly": Only the root bar — sub-path bar hidden.
     * - "activeOnly": Only the active (sub-path) bar — root bar hidden.
     */
    progressLayout: { type: String as PropType<ProgressLayout>, default: "merged" },
    /**
     * Services object passed through context to all step components.
     * Step components access it via `usePathContext<TData, TServices>()`.
     */
    services: { type: Object as PropType<object | null>, default: null },
    /** While true, the shell and its steps show errors (`usePathContext().showErrors`) before the user attempts Next. Useful when this shell is nested inside a step of an outer shell: bind to the outer snapshot's `hasAttemptedNext`. It does not touch the engine. */
    validateWhen: { type: Boolean, default: false },
  },
  emits: ["complete", "cancel", "event"],
  setup(props, { slots, emit, expose }) {
    // Read the outer PathShell's context BEFORE providing our own.
    const outerCtx = inject(PathInjectionKey, null);

    // When remounting under restoreKey, rebuild the inner engine from the state the
    // previous instance exported, instead of starting the path and jumping to the
    // step (which re-ran onEnter/onLeave and lost attempted / visited state).
    const restoredEngine: PathEngine | null = (() => {
      if (props.engine || !props.restoreKey || !outerCtx) return null;
      const stored = outerCtx.path.snapshot.value?.data[props.restoreKey] as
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
    const currentEngine = (): PathEngine => toRaw(props.engine) ?? ownEngine;

    const pathReturn = usePath({
      engine: currentEngine,
      onEvent(event) {
        emit("event", event);
        if (event.type === "completed") emit("complete", event.data);
        if (event.type === "cancelled") emit("cancel", event.data);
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

    // Errors show once the user has attempted Next, after validate(), or
    // while validateWhen is true.
    const showErrors = computed(() => {
      const snap = snapshot.value;
      return props.validateWhen || (!!snap && (snap.hasAttemptedNext || snap.hasValidated));
    });

    // Provide context so child components can use usePathContext()
    provide(PathInjectionKey, {
      path: pathReturn,
      get services() {
        return props.services ?? null;
      },
      showErrors,
    });

    const started = ref(false);
    onMounted(() => {
      // Skip auto-start when an external engine has been provided — the caller
      // is responsible for starting it (e.g. via restoreOrStart).
      if (props.autoStart && !started.value && !props.engine && !restoredEngine) {
        started.value = true;
        // Nothing usable under restoreKey (none stored, or a definition the
        // stored state no longer fits): start fresh.
        void start(props.path, props.initialData);
      }
    });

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
    const question = shallowRef<CancelQuestion | null>(null);
    const prompt = createCancelPrompt((q) => (question.value = q));
    watch(snapshot, (snap) => prompt.update(snap as PathSnapshot | null), { flush: "sync" });
    onBeforeUnmount(() => prompt.answer(false));
    // The app's own cancels stay direct; only the shell's Cancel buttons ask.
    const pressCancel = () => confirmThenCancel(currentEngine(), props.confirm ?? prompt.ask);
    // Focus moves to Keep, the harmless choice, and back to Cancel after it.
    const keepButton = shallowRef<HTMLButtonElement | null>(null);
    const cancelButton = shallowRef<HTMLButtonElement | null>(null);
    watch(question, (q) => q && keepButton.value?.focus(), { flush: "post" });
    const keep = () => {
      prompt.answer(false);
      void nextTick(() => cancelButton.value?.focus());
    };

    // Expose restart() on the component instance so parent refs can call it:
    //   const shellRef = ref();  →  shellRef.value.restart()
    expose({ restart: () => restart() });

    return () => {
      const snap = snapshot.value as PathSnapshot | null;

      if (!snap) {
        return h(
          "div",
          { class: "pw-shell" },
          h("div", { class: "pw-shell__empty" }, [
            h("p", "No active path."),
            !props.autoStart
              ? h(
                  "button",
                  {
                    type: "button",
                    class: "pw-shell__start-btn",
                    onClick: () => start(props.path, props.initialData),
                  },
                  "Start"
                )
              : null,
          ])
        );
      }

      const effectiveHideProgress = props.hideProgress || props.layout === "tabs";
      const effectiveHideFooter = props.hideFooter || props.layout === "tabs";

      if (snap.status === "completed") {
        const showCompletionProgress = !effectiveHideProgress && snap.stepCount > 1;
        return h("div", { class: "pw-shell" }, [
          showCompletionProgress && renderVueHeader(snap),
          h(
            "div",
            { class: "pw-shell__body" },
            slots.completion
              ? slots.completion({ snapshot: snap })
              : h("div", { class: "pw-shell__completion" }, [
                  h("p", { class: "pw-shell__completion-message" }, "All done."),
                  h(
                    "button",
                    {
                      type: "button",
                      class: "pw-shell__completion-restart",
                      onClick: () => restart(),
                    },
                    "Start over"
                  ),
                ])
          ),
        ]);
      }

      // Step slots are named `pathId:stepId`; for a StepChoice, the inner step's id.
      const stepSlot = slots[`${snap.pathId}:${snap.formId ?? snap.stepId}`];
      const stepContent = stepSlot ? stepSlot({ snapshot: snap }) : null;

      const showRoot = !effectiveHideProgress && !!snap.rootProgress && props.progressLayout !== "activeOnly";
      const showActive =
        !effectiveHideProgress &&
        (slots.header
          ? true
          : (snap.stepCount > 1 || snap.nestingLevel > 0) && props.progressLayout !== "rootOnly");
      const shellClass =
        props.progressLayout !== "merged"
          ? ["pw-shell", `pw-shell--progress-${props.progressLayout}`]
          : "pw-shell";

      const hasWarnings = Object.keys(snap.fieldWarnings).length > 0;

      return h("div", { class: shellClass }, [
        // Root progress — persistent top-level bar visible during sub-paths
        showRoot && renderVueRootProgress(snap.rootProgress!),
        // Header — progress (active path)
        showActive &&
          (slots.header
            ? slots.header({ snapshot: snap })
            : (snap.stepCount > 1 || snap.nestingLevel > 0) && renderVueHeader(snap)),
        // Body — step content
        h("div", { class: "pw-shell__body" }, stepContent ?? []),
        // Validation messages — suppressed when validationDisplay="inline"
        props.validationDisplay !== "inline" && showErrors.value && Object.keys(snap.fieldErrors).length > 0
          ? h(
              "div",
              { role: "alert" },
              h(
                "ul",
                { class: "pw-shell__validation" },
                Object.entries(snap.fieldErrors).map(([key, msg]) =>
                  h("li", { key, class: "pw-shell__validation-item" }, [
                    key !== "_"
                      ? h("span", { class: "pw-shell__validation-label" }, formatFieldKey(key))
                      : null,
                    msg,
                  ])
                )
              )
            )
          : null,
        // Warning messages — non-blocking, shown immediately (no hasAttemptedNext gate).
        // A polite live region is only read out if it was there before its content,
        // so it is always present. Out of the flow while empty, to take no gap.
        props.validationDisplay !== "inline"
          ? h(
              "div",
              { role: "status", style: hasWarnings ? undefined : { position: "absolute" } },
              hasWarnings
                ? h(
                    "ul",
                    { class: "pw-shell__warnings" },
                    Object.entries(snap.fieldWarnings).map(([key, msg]) =>
                      h("li", { key, class: "pw-shell__warnings-item" }, [
                        key !== "_"
                          ? h("span", { class: "pw-shell__warnings-label" }, formatFieldKey(key))
                          : null,
                        msg,
                      ])
                    )
                  )
                : undefined
            )
          : null,
        // Blocking error — guard returned { allowed: false, reason }
        props.validationDisplay !== "inline" && showErrors.value && snap.blockingError
          ? h("p", { class: "pw-shell__blocking-error", role: "alert" }, snap.blockingError)
          : null,
        // Error panel — replaces footer when an async operation has failed
        snap.status === "error" && snap.error
          ? renderVueErrorPanel(snap, actions)
          : // Footer — navigation
            !effectiveHideFooter
            ? slots.footer
              ? slots.footer({ snapshot: snap, actions })
              : cancelQuestionApplies(question.value, snap)
                ? renderVueConfirmPanel(question.value.message, snap, {
                    keepLabel: props.keepLabel,
                    discardLabel: props.discardLabel,
                    keepRef: (el) => (keepButton.value = el),
                    onKeep: keep,
                    onDiscard: () => prompt.answer(true),
                  })
                : renderVueFooter(snap, actions, props, pressCancel, (el) => (cancelButton.value = el))
            : null,
      ]);
    };
  },
});

// ---------------------------------------------------------------------------
// Root progress (compact top-level bar visible during sub-paths)
// ---------------------------------------------------------------------------

function renderVueRootProgress(root: RootProgress): VNode {
  return h("div", { class: "pw-shell__root-progress" }, [
    h(
      "div",
      { class: "pw-shell__steps", role: "list" },
      root.steps.map((step, i) =>
        h(
          "div",
          {
            key: step.id,
            class: ["pw-shell__step", `pw-shell__step--${step.status}`],
            role: "listitem",
            "aria-current": step.status === "current" ? "step" : undefined,
          },
          [
            h("span", { class: "pw-shell__step-dot" }, step.status === "completed" ? "✓" : String(i + 1)),
            h("span", { class: "pw-shell__step-label" }, step.title ?? step.id),
          ]
        )
      )
    ),
    h(
      "div",
      { class: "pw-shell__track" },
      h("div", {
        class: "pw-shell__track-fill",
        style: { width: `${root.progress * 100}%` },
      })
    ),
  ]);
}

// ---------------------------------------------------------------------------
// Default header (progress indicator)
// ---------------------------------------------------------------------------

function renderVueHeader(snapshot: PathSnapshot): VNode {
  return h("div", { class: "pw-shell__header" }, [
    h(
      "div",
      { class: "pw-shell__steps", role: "list" },
      snapshot.steps.map((step, i) =>
        h(
          "div",
          {
            key: step.id,
            class: ["pw-shell__step", `pw-shell__step--${step.status}`],
            role: "listitem",
            "aria-current": step.status === "current" ? "step" : undefined,
          },
          [
            h("span", { class: "pw-shell__step-dot" }, step.status === "completed" ? "✓" : String(i + 1)),
            h("span", { class: "pw-shell__step-label" }, step.title ?? step.id),
          ]
        )
      )
    ),
    h(
      "div",
      { class: "pw-shell__track" },
      h("div", {
        class: "pw-shell__track-fill",
        style: { width: `${snapshot.progress * 100}%` },
      })
    ),
  ]);
}

// ---------------------------------------------------------------------------
// Error panel
// ---------------------------------------------------------------------------

function renderVueErrorPanel(snapshot: PathSnapshot, actions: PathShellActions): VNode {
  const { error, hasPersistence } = snapshot;
  if (!error) return h("div", null);
  const escalated = error.retryCount >= 2;
  const title = escalated ? "Still having trouble." : "Something went wrong.";
  const phaseMsg = errorPhaseMessage(error.phase);

  return h("div", { class: "pw-shell__error", role: "alert" }, [
    h("div", { class: "pw-shell__error-title" }, title),
    h("div", { class: "pw-shell__error-message" }, phaseMsg + (error.message ? ` ${error.message}` : "")),
    h("div", { class: "pw-shell__error-actions" }, [
      !escalated
        ? h(
            "button",
            {
              type: "button",
              class: "pw-shell__btn pw-shell__btn--retry",
              onClick: actions.retry,
            },
            "Try again"
          )
        : null,
      hasPersistence
        ? h(
            "button",
            {
              type: "button",
              class: `pw-shell__btn ${escalated ? "pw-shell__btn--retry" : "pw-shell__btn--suspend"}`,
              onClick: actions.suspend,
            },
            "Save and come back later"
          )
        : null,
      escalated && !hasPersistence
        ? h(
            "button",
            {
              type: "button",
              class: "pw-shell__btn pw-shell__btn--retry",
              onClick: actions.retry,
            },
            "Try again"
          )
        : null,
    ]),
  ]);
}

// ---------------------------------------------------------------------------
// Default confirm panel — asks a path's confirmCancel question
// ---------------------------------------------------------------------------

function renderVueConfirmPanel(
  message: string,
  snapshot: PathSnapshot,
  panel: {
    keepLabel: string;
    discardLabel: string;
    keepRef: (el: HTMLButtonElement | null) => void;
    onKeep: () => void;
    onDiscard: () => void;
  }
): VNode {
  return h(
    "div",
    {
      // Keyed, so that the footer's elements are not reused for it: focus has to
      // move to a new button for a screen reader to announce the panel.
      key: "confirm",
      class: "pw-shell__confirm",
      role: "group",
      "aria-label": message,
      onKeydown: (e: KeyboardEvent) => {
        if (e.key !== "Escape") return;
        // Not also for a dialog around the shell.
        e.preventDefault();
        e.stopPropagation();
        panel.onKeep();
      },
    },
    [
      h("p", { class: "pw-shell__confirm-message" }, message),
      h("div", { class: "pw-shell__confirm-actions" }, [
        h(
          "button",
          {
            type: "button",
            ref: (el) => panel.keepRef(el as HTMLButtonElement | null),
            class: "pw-shell__btn pw-shell__btn--keep",
            onClick: panel.onKeep,
          },
          panel.keepLabel
        ),
        h(
          "button",
          {
            type: "button",
            class: "pw-shell__btn pw-shell__btn--discard",
            disabled: snapshot.pending !== null,
            onClick: panel.onDiscard,
          },
          panel.discardLabel
        ),
      ]),
    ]
  );
}

// ---------------------------------------------------------------------------
// Default footer (navigation buttons)
// ---------------------------------------------------------------------------

function renderVueFooter(
  snapshot: PathSnapshot,
  actions: PathShellActions,
  props: {
    backLabel: string;
    nextLabel: string;
    completeLabel: string;
    loadingLabel?: string;
    cancelLabel: string;
    hideCancel: boolean;
    layout: "wizard" | "form" | "auto" | "tabs";
  },
  onCancel: () => void,
  cancelRef: (el: HTMLButtonElement | null) => void
): VNode {
  // Auto-detect layout: single-step top-level paths use "form", everything else uses "wizard"
  const resolvedLayout =
    props.layout === "auto" || props.layout === "tabs"
      ? snapshot.stepCount === 1 && snapshot.nestingLevel === 0
        ? "form"
        : "wizard"
      : props.layout;

  const isFormMode = resolvedLayout === "form";

  return h("div", { class: "pw-shell__footer" }, [
    h("div", { class: "pw-shell__footer-left" }, [
      // Form mode: Cancel on the left
      isFormMode && !props.hideCancel
        ? h(
            "button",
            {
              type: "button",
              class: "pw-shell__btn pw-shell__btn--cancel",
              disabled: snapshot.pending !== null,
              ref: (el) => cancelRef(el as HTMLButtonElement | null),
              onClick: onCancel,
            },
            props.cancelLabel
          )
        : null,
      // Wizard mode: Back on the left
      !isFormMode && !snapshot.isFirstStep
        ? h(
            "button",
            {
              type: "button",
              class: "pw-shell__btn pw-shell__btn--back",
              disabled: snapshot.pending !== null || !snapshot.canMovePrevious,
              onClick: actions.previous,
            },
            props.backLabel
          )
        : null,
    ]),
    h("div", { class: "pw-shell__footer-right" }, [
      // Wizard mode: Cancel on the right
      !isFormMode && !props.hideCancel
        ? h(
            "button",
            {
              type: "button",
              class: "pw-shell__btn pw-shell__btn--cancel",
              disabled: snapshot.pending !== null,
              ref: (el) => cancelRef(el as HTMLButtonElement | null),
              onClick: onCancel,
            },
            props.cancelLabel
          )
        : null,
      // Both modes: Submit on the right
      h(
        "button",
        {
          type: "button",
          class: ["pw-shell__btn pw-shell__btn--next", snapshot.pending !== null && "pw-shell__btn--loading"]
            .filter(Boolean)
            .join(" "),
          disabled: snapshot.pending !== null,
          onClick: actions.next,
        },
        snapshot.pending !== null && props.loadingLabel
          ? props.loadingLabel
          : snapshot.isLastStep
            ? props.completeLabel
            : props.nextLabel
      ),
    ]),
  ]);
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
