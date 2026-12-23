<script lang="ts">
  import { onDestroy, onMount, tick } from "svelte";
  import {
    usePath,
    setPathContext,
    getPathContextOrNull,
    formatFieldKey,
    errorPhaseMessage,
  } from "./index.svelte.js";
  import type {
    PathDefinition,
    PathData,
    PathEngine,
    PathEvent,
    PathSnapshot,
    ProgressLayout,
    PathShellActions,
  } from "./index.svelte.js";
  import {
    PathEngine as PathEngineClass,
    cancelQuestionApplies,
    confirmThenCancel,
    createCancelPrompt,
  } from "@daltonr/pathwrite-core";
  import type { CancelQuestion, RestoreKeyValue, SerializedPathState } from "@daltonr/pathwrite-core";
  import type { Snippet, Component } from "svelte";

  interface Props {
    path?: PathDefinition;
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
    /** While true, the shell and its steps show errors (`usePathContext().showErrors`) before the user attempts Next. Useful when this shell is nested inside a step of an outer shell: bind to the outer snapshot's `hasAttemptedNext`. It does not touch the engine. */
    validateWhen?: boolean;
    /**
     * Shell layout mode:
     * - "auto" (default): Uses "form" for single-step top-level paths, "wizard" otherwise.
     * - "wizard": Progress header + Back button on left, Cancel and Submit together on right.
     * - "form": Progress header + Cancel on left, Submit alone on right. Back button never shown.
     * - "tabs": No progress header, no footer. Use for tabbed interfaces with a custom tab bar inside the step body.
     */
    layout?: "wizard" | "form" | "auto" | "tabs";
    /**
     * Controls whether the shell renders its auto-generated field-error summary box.
     * - `"summary"` (default): Shell renders the labeled error list below the step body.
     * - `"inline"`: Suppress the summary — handle errors inside the step template instead.
     * - `"both"`: Render the shell summary AND whatever the step template renders.
     */
    validationDisplay?: "summary" | "inline" | "both";
    /**
     * Controls how progress bars are arranged when a sub-path is active.
     * - "merged" (default): Root and sub-path bars in one card.
     * - "split": Root and sub-path bars as separate cards.
     * - "rootOnly": Only the root bar — sub-path bar hidden.
     * - "activeOnly": Only the active (sub-path) bar — root bar hidden.
     */
    progressLayout?: ProgressLayout;
    /**
     * Services object passed through context to all step components.
     * Step components access it via `usePathContext<TData, TServices>()`.
     */
    services?: unknown;
    /**
     * Step components keyed `"pathId:stepId"`, for every step the shell can
     * show, including sub-path steps. For a StepChoice, `stepId` is the
     * selected inner step's id (`formId`). The shell renders the active step's
     * component with no props — step components read the path through
     * `usePathContext()`.
     */
    steps?: Record<string, Component>;
    // Callback props replace event dispatching in Svelte 5
    oncomplete?: (data: PathData) => void;
    oncancel?: (data: PathData) => void;
    onevent?: (event: PathEvent) => void;
    // Optional override snippets for header and footer
    header?: Snippet<[PathSnapshot]>;
    footer?: Snippet<[PathSnapshot, PathShellActions]>;
    /** Snippet rendered when `snapshot.status === "completed"`. Defaults to a simple "All done." panel with a restart button. */
    completion?: Snippet<[PathSnapshot]>;
  }

  let {
    path,
    engine: engineProp,
    initialData = {},
    restoreKey = undefined,
    autoStart = true,
    backLabel = "Previous",
    nextLabel = "Next",
    completeLabel = "Complete",
    loadingLabel = undefined,
    cancelLabel = "Cancel",
    confirm,
    keepLabel = "Keep",
    discardLabel = "Discard",
    hideCancel = false,
    hideProgress = false,
    hideFooter = false,
    validateWhen = false,
    layout = "auto",
    validationDisplay = "summary",
    progressLayout = "merged",
    services = null,
    steps = {},
    oncomplete,
    oncancel,
    onevent,
    header,
    footer,
    completion,
    // Not part of `Props` (which has no index signature, so a stray prop is a
    // type error): kept only for the runtime camelCase-callback warning below.
    ...rest
  }: Props = $props();

  // Read outer PathShell context BEFORE setting our own — gives access to
  // parent shell's snapshot and setData for restoreKey auto-wiring.
  const outerCtx = getPathContextOrNull();

  // When remounting under restoreKey, rebuild the inner engine from the state the
  // previous instance exported, instead of starting the path and jumping to the
  // step (which re-ran onEnter/onLeave and lost attempted / visited state).
  // svelte-ignore state_referenced_locally — read once at init on purpose: restore happens at mount only
  const restoredEngine: PathEngine | null = (() => {
    if (engineProp || !restoreKey || !outerCtx || !path) return null;
    const stored = outerCtx.snapshot?.data[restoreKey] as
      { serializedState?: SerializedPathState } | undefined;
    if (!stored || typeof stored !== "object" || !stored.serializedState) return null;
    try {
      return PathEngineClass.fromState(stored.serializedState, { [path.id]: path });
    } catch {
      return null; // unusable state (e.g. the path definition changed): start fresh below
    }
  })();
  // The shell's own engine is created once; an `engine` prop — present at
  // mount or arriving later — always takes precedence and is adopted by usePath.
  const ownEngine: PathEngine = restoredEngine ?? new PathEngineClass();
  const currentEngine = (): PathEngine => engineProp ?? ownEngine;

  // Initialize path engine
  const pathReturn = usePath({
    get engine() {
      return currentEngine();
    },
    onEvent: (event) => {
      onevent?.(event);
      if (event.type === "completed") oncomplete?.(event.data);
      if (event.type === "cancelled") oncancel?.(event.data);
      if (restoreKey && outerCtx && event.type === "stateChanged") {
        const serializedState = currentEngine().exportState();
        if (serializedState) {
          void outerCtx.setData(restoreKey, {
            data: event.snapshot.data,
            serializedState,
          } satisfies RestoreKeyValue);
        }
      }
    },
  });

  const {
    start,
    startSubPath,
    next,
    previous,
    cancel,
    goToStep,
    goToStepChecked,
    setData,
    resetStep,
    restart: restartFn,
    retry,
    suspend,
    validate,
  } = pathReturn;

  // Provide context for child step components
  setPathContext({
    get snapshot() {
      return pathReturn.snapshot;
    },
    start,
    startSubPath,
    validate,
    next,
    previous,
    cancel,
    goToStep,
    goToStepChecked,
    setData,
    resetStep,
    restart: () => restartFn(),
    retry,
    suspend,
    get services() {
      return services;
    },
    get showErrors() {
      return showErrors;
    },
  });

  // Dev-mode warning: camelCase callback props are silently ignored in Svelte.
  // Warn if the user passed onComplete/onCancel/onEvent instead of the correct
  // lowercase forms oncomplete/oncancel/onevent (a type error in TypeScript,
  // but plain JavaScript callers get no such hint). Runs once, on mount (a
  // closure — reading the props at the top level would only capture their
  // initial value).
  // `import.meta.env` is a bundler convention (Vite); the cast keeps this
  // package free of Vite's ambient types.
  const isDev = (import.meta as { env?: { DEV?: boolean } }).env?.DEV !== false;
  onMount(() => {
    if (!isDev) return;
    const camelCallbacks = ["onComplete", "onCancel", "onEvent"] as const;
    for (const name of camelCallbacks) {
      if (name in rest) {
        console.warn(
          `[PathShell] "${name}" was passed but will be ignored. Svelte uses lowercase callback props — use "${name.toLowerCase()}" instead.`
        );
      }
    }
  });

  // Auto-start the path when no external engine is provided
  let started = false;
  onMount(() => {
    if (autoStart && !started && !engineProp && !restoredEngine) {
      if (!path) throw new Error('[PathShell] "path" is required when no "engine" is provided');
      started = true;
      // Nothing usable under restoreKey (none stored, or a definition the
      // stored state no longer fits): start fresh.
      void start(path, initialData ?? {});
    }
  });

  function warnMissingStep(key: string): void {
    console.warn(`[PathShell] No step component found for "${key}". Pass it in the \`steps\` record.`);
  }

  let snap = $derived(pathReturn.snapshot);
  // Errors show once the user has attempted Next, after validate(), or while
  // validateWhen is true.
  let showErrors = $derived(validateWhen || (!!snap && (snap.hasAttemptedNext || snap.hasValidated)));
  let stepKey = $derived(snap ? `${snap.pathId}:${snap.formId ?? snap.stepId}` : "");
  let actions: PathShellActions = $derived({
    next,
    previous,
    cancel,
    goToStep,
    goToStepChecked,
    setData,
    restart: () => restartFn(),
    retry,
    suspend,
  });

  // The question shown in place of the footer when Cancel needs confirming.
  let question = $state.raw<CancelQuestion | null>(null);
  const prompt = createCancelPrompt((q) => (question = q));
  $effect(() => prompt.update(snap));
  onDestroy(() => prompt.answer(false));
  let asking = $derived(cancelQuestionApplies(question, snap) ? question : null);
  // The app's own cancels stay direct; only the shell's Cancel buttons ask.
  const pressCancel = () => confirmThenCancel(currentEngine(), confirm ?? prompt.ask);
  // Focus moves to Keep, the harmless choice, and back to Cancel after it.
  let cancelButton = $state<HTMLButtonElement | null>(null);
  const focusOnMount = (button: HTMLButtonElement) => button.focus();
  async function keep(): Promise<void> {
    prompt.answer(false);
    await tick();
    cancelButton?.focus();
  }
  function keepOnEscape(e: KeyboardEvent): void {
    if (e.key !== "Escape") return;
    // Not also for a dialog around the shell.
    e.preventDefault();
    e.stopPropagation();
    void keep();
  }

  let effectiveHideProgress = $derived(hideProgress || layout === "tabs");
  let effectiveHideFooter = $derived(hideFooter || layout === "tabs");

  // Auto-detect footer layout: single-step top-level paths use "form", everything else uses "wizard"
  let resolvedFooterLayout = $derived(
    (layout === "auto" || layout === "tabs") && snap
      ? snap.stepCount === 1 && snap.nestingLevel === 0
        ? "form"
        : "wizard"
      : layout === "auto" || layout === "tabs"
        ? "wizard"
        : layout
  );

  /**
   * Restart the active path from step 1 with the original `initialData`,
   * without unmounting the shell. Use with `bind:this`:
   *
   * ```svelte
   * <PathShell bind:this={shellRef} path={myPath} />
   * <button onclick={() => shellRef.restart()}>Try Again</button>
   * ```
   */
  export function restart(): Promise<void> {
    return pathReturn.restart();
  }
</script>

<div class="pw-shell {progressLayout !== 'merged' ? `pw-shell--progress-${progressLayout}` : ''}">
  {#if !snap}
    <div class="pw-shell__empty">
      <p>No active path.</p>
      {#if !autoStart}
        <button type="button" class="pw-shell__start-btn" onclick={() => path && start(path, initialData)}>
          Start
        </button>
      {/if}
    </div>
  {:else if snap.status === "completed"}
    <!-- Completion panel: shown after stayOnFinal completion -->
    {#if !effectiveHideProgress && snap.stepCount > 1}
      <div class="pw-shell__header">
        <div class="pw-shell__steps" role="list">
          {#each snap.steps as step, i}
            <div
              class="pw-shell__step pw-shell__step--{step.status}"
              role="listitem"
              aria-current={step.status === "current" ? "step" : undefined}
            >
              <span class="pw-shell__step-dot">✓</span>
              <span class="pw-shell__step-label">{step.title ?? step.id}</span>
            </div>
          {/each}
        </div>
        <div class="pw-shell__track">
          <div class="pw-shell__track-fill" style="width: 100%"></div>
        </div>
      </div>
    {/if}
    <div class="pw-shell__body">
      {#if completion}
        {@render completion(snap)}
      {:else}
        <div class="pw-shell__completion">
          <p class="pw-shell__completion-message">All done.</p>
          <button type="button" class="pw-shell__completion-restart" onclick={() => restartFn()}>
            Start over
          </button>
        </div>
      {/if}
    </div>
  {:else}
    <!-- Root progress: persistent top-level bar visible during sub-paths -->
    {#if !effectiveHideProgress && snap.rootProgress && progressLayout !== "activeOnly"}
      <div class="pw-shell__root-progress">
        <div class="pw-shell__steps" role="list">
          {#each snap.rootProgress.steps as step, i}
            <div
              class="pw-shell__step pw-shell__step--{step.status}"
              role="listitem"
              aria-current={step.status === "current" ? "step" : undefined}
            >
              <span class="pw-shell__step-dot">
                {step.status === "completed" ? "✓" : i + 1}
              </span>
              <span class="pw-shell__step-label">{step.title ?? step.id}</span>
            </div>
          {/each}
        </div>
        <div class="pw-shell__track">
          <div class="pw-shell__track-fill" style="width: {snap.rootProgress.progress * 100}%"></div>
        </div>
      </div>
    {/if}

    <!-- Header: progress indicator (overridable via header snippet). Only the
         default one hides under "rootOnly" or for a single-step path. -->
    {#if !effectiveHideProgress}
      {#if header}
        {@render header(snap)}
      {:else if (snap.stepCount > 1 || snap.nestingLevel > 0) && progressLayout !== "rootOnly"}
        <div class="pw-shell__header">
          <div class="pw-shell__steps" role="list">
            {#each snap.steps as step, i}
              <div
                class="pw-shell__step pw-shell__step--{step.status}"
                role="listitem"
                aria-current={step.status === "current" ? "step" : undefined}
              >
                <span class="pw-shell__step-dot">
                  {step.status === "completed" ? "✓" : i + 1}
                </span>
                <span class="pw-shell__step-label">{step.title ?? step.id}</span>
              </div>
            {/each}
          </div>
          <div class="pw-shell__track">
            <div class="pw-shell__track-fill" style="width: {snap.progress * 100}%"></div>
          </div>
        </div>
      {/if}
    {/if}

    <!-- Body: the active step's component from the `steps` record, keyed
         `pathId:stepId` (for a StepChoice, the selected inner step's id). -->
    <div class="pw-shell__body">
      {#if steps[stepKey]}
        {@const StepComponent = steps[stepKey]}
        <StepComponent />
      {:else}
        {warnMissingStep(stepKey)}
        <p>No content for step "{stepKey}"</p>
      {/if}
    </div>

    <!-- Validation messages — suppressed when validationDisplay="inline" -->
    {#if validationDisplay !== "inline" && showErrors && Object.keys(snap.fieldErrors).length > 0}
      <div role="alert">
        <ul class="pw-shell__validation">
          {#each Object.entries(snap.fieldErrors) as [key, msg]}
            <li class="pw-shell__validation-item">
              {#if key !== "_"}<span class="pw-shell__validation-label">{formatFieldKey(key)}</span>{/if}{msg}
            </li>
          {/each}
        </ul>
      </div>
    {/if}

    <!-- Warning messages — non-blocking, shown immediately (no hasAttemptedNext gate).
         A polite live region is only read out if it was there before its content,
         so it is always present. Out of the flow while empty, to take no gap. -->
    {#if validationDisplay !== "inline"}
      {@const hasWarnings = Object.keys(snap.fieldWarnings).length > 0}
      <div role="status" style:position={hasWarnings ? undefined : "absolute"}>
        {#if hasWarnings}
          <ul class="pw-shell__warnings">
            {#each Object.entries(snap.fieldWarnings) as [key, msg]}
              <li class="pw-shell__warnings-item">
                {#if key !== "_"}<span class="pw-shell__warnings-label">{formatFieldKey(key)}</span>{/if}{msg}
              </li>
            {/each}
          </ul>
        {/if}
      </div>
    {/if}

    <!-- Blocking error — guard returned { allowed: false, reason } -->
    {#if validationDisplay !== "inline" && showErrors && snap.blockingError}
      <p class="pw-shell__blocking-error" role="alert">{snap.blockingError}</p>
    {/if}

    <!-- Error panel: replaces footer when an async operation has failed -->
    {#if snap.status === "error" && snap.error}
      {@const err = snap.error}
      {@const escalated = err.retryCount >= 2}
      <div class="pw-shell__error" role="alert">
        <div class="pw-shell__error-title">
          {escalated ? "Still having trouble." : "Something went wrong."}
        </div>
        <div class="pw-shell__error-message">
          {errorPhaseMessage(err.phase)}{err.message ? ` ${err.message}` : ""}
        </div>
        <div class="pw-shell__error-actions">
          {#if !escalated}
            <button type="button" class="pw-shell__btn pw-shell__btn--retry" onclick={retry}>Try again</button
            >
          {/if}
          {#if snap.hasPersistence}
            <button
              type="button"
              class="pw-shell__btn {escalated ? 'pw-shell__btn--retry' : 'pw-shell__btn--suspend'}"
              onclick={suspend}>Save and come back later</button
            >
          {/if}
          {#if escalated && !snap.hasPersistence}
            <button type="button" class="pw-shell__btn pw-shell__btn--retry" onclick={retry}>Try again</button
            >
          {/if}
        </div>
      </div>
      <!-- Footer: navigation buttons (overridable via footer snippet) -->
    {:else if !effectiveHideFooter && footer}
      {@render footer(snap, actions)}
      <!-- Confirm panel: asks the path's confirmCancel question -->
    {:else if !effectiveHideFooter && asking}
      <!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
      <div class="pw-shell__confirm" role="group" aria-label={asking.message} onkeydown={keepOnEscape}>
        <p class="pw-shell__confirm-message">{asking.message}</p>
        <div class="pw-shell__confirm-actions">
          <button type="button" class="pw-shell__btn pw-shell__btn--keep" onclick={keep} use:focusOnMount>
            {keepLabel}
          </button>
          <button
            type="button"
            class="pw-shell__btn pw-shell__btn--discard"
            disabled={snap.pending !== null}
            onclick={() => prompt.answer(true)}
          >
            {discardLabel}
          </button>
        </div>
      </div>
    {:else if !effectiveHideFooter}
      <div class="pw-shell__footer">
        <div class="pw-shell__footer-left">
          {#if resolvedFooterLayout === "form" && !hideCancel}
            <!-- Form mode: Cancel on the left -->
            <button
              type="button"
              class="pw-shell__btn pw-shell__btn--cancel"
              disabled={snap.pending !== null}
              bind:this={cancelButton}
              onclick={pressCancel}
            >
              {cancelLabel}
            </button>
          {:else if resolvedFooterLayout === "wizard" && !snap.isFirstStep}
            <!-- Wizard mode: Back on the left -->
            <button
              type="button"
              class="pw-shell__btn pw-shell__btn--back"
              disabled={snap.pending !== null || !snap.canMovePrevious}
              onclick={previous}
            >
              {backLabel}
            </button>
          {/if}
        </div>
        <div class="pw-shell__footer-right">
          {#if resolvedFooterLayout === "wizard" && !hideCancel}
            <!-- Wizard mode: Cancel on the right -->
            <button
              type="button"
              class="pw-shell__btn pw-shell__btn--cancel"
              disabled={snap.pending !== null}
              bind:this={cancelButton}
              onclick={pressCancel}
            >
              {cancelLabel}
            </button>
          {/if}
          <!-- Both modes: Submit on the right -->
          <button
            type="button"
            class="pw-shell__btn pw-shell__btn--next"
            class:pw-shell__btn--loading={snap.pending !== null}
            disabled={snap.pending !== null}
            onclick={next}
          >
            {snap.pending !== null && loadingLabel
              ? loadingLabel
              : snap.isLastStep
                ? completeLabel
                : nextLabel}
          </button>
        </div>
      </div>
    {/if}
  {/if}
</div>

<style>
  /* Component-level styles inherited from shell.css */
</style>
