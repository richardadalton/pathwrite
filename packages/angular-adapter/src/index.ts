import {
  Injectable,
  OnDestroy,
  DestroyRef,
  computed,
  signal,
  Signal,
  WritableSignal,
  inject,
} from "@angular/core";
import { BehaviorSubject, Observable, Subject } from "rxjs";
import { PathData, PathDefinition, PathEngine, PathEvent, PathSnapshot } from "@daltonr/pathwrite-core";

/**
 * Angular facade over PathEngine. Provide at component level for an isolated
 * instance per component; Angular handles cleanup via ngOnDestroy.
 *
 * The optional generic `TData` narrows `start()`, `state$`, `stateSignal`,
 * `events$`, `snapshot()`, `setData()` and the underlying `engine` to your
 * data shape. It is a **type-level assertion** — no runtime validation is
 * performed. Angular's injector cannot infer a type argument, so inject as
 * `PathFacade` (untyped default) then cast:
 *
 * ```typescript
 * const facade = inject(PathFacade) as PathFacade<MyData>;
 * facade.snapshot()?.data.name; // typed as string (or whatever MyData defines)
 * ```
 *
 * The default type parameter keeps the loose surface: an untyped `PathFacade`
 * accepts any `PathDefinition` and any `setData` key.
 */
@Injectable()
export class PathFacade<TData extends PathData = PathData> implements OnDestroy {
  private _engine = new PathEngine<TData>();
  private readonly _state$ = new BehaviorSubject<PathSnapshot<TData> | null>(null);
  private readonly _events$ = new Subject<PathEvent<TData>>();
  private _unsubscribeFromEngine: () => void = () => {};
  private readonly _stateSignal = signal<PathSnapshot<TData> | null>(null);

  /**
   * Arbitrary services object passed via `[services]` on `<pw-shell>`.
   * Read it in step components via `usePathContext<TData, TServices>().services`.
   * Set directly by `PathShellComponent` — do not set this manually.
   */
  public services: unknown = null;

  /**
   * The `[validateWhen]` input of the `<pw-shell>` that provides this facade.
   * Set by `PathShellComponent` — do not set this manually.
   */
  public readonly validateWhen: WritableSignal<boolean> = signal(false);

  public readonly state$: Observable<PathSnapshot<TData> | null> = this._state$.asObservable();
  public readonly events$: Observable<PathEvent<TData>> = this._events$.asObservable();
  /** Signal version of state$. Updates on every path state change. Requires Angular 16+. */
  public readonly stateSignal: Signal<PathSnapshot<TData> | null> = this._stateSignal.asReadonly();

  /**
   * Whether to show `fieldErrors` now: true once the user has attempted Next,
   * after `validate()`, or while the shell's `[validateWhen]` is true. Read it
   * rather than `snapshot.hasAttemptedNext`, so a nested shell's steps honour
   * `validateWhen`.
   */
  public readonly showErrors: Signal<boolean> = computed(() => {
    const s = this._stateSignal();
    return this.validateWhen() || (!!s && (s.hasAttemptedNext || s.hasValidated));
  });

  public constructor() {
    this.connectEngine(this._engine);
  }

  /** The engine this facade is connected to (its own, or the one given to `adoptEngine`). */
  public get engine(): PathEngine<TData> {
    return this._engine;
  }

  /**
   * Adopt an externally-managed `PathEngine` — for example, the engine returned
   * by `restoreOrStart()` from `@daltonr/pathwrite-store`.
   *
   * The facade immediately reflects the engine's current state and forwards all
   * subsequent events. The **caller** is responsible for the engine's lifecycle
   * (starting, cleanup); the facade only subscribes to it.
   *
   * ```typescript
   * const { engine } = await restoreOrStart({ store, key, path, initialData, observers: [...] });
   * facade.adoptEngine(engine);
   * ```
   *
   * The engine's data type must match the facade's. Adopting an untyped
   * `PathEngine` into a `PathFacade<MyData>` is the same type-level assertion
   * as the inject cast: `facade.adoptEngine(engine as PathEngine<MyData>)`.
   */
  public adoptEngine(engine: PathEngine<TData>): void {
    // Disconnect from whatever engine we're currently listening to
    this._unsubscribeFromEngine();
    this._engine = engine;
    this.connectEngine(engine);
  }

  private connectEngine(engine: PathEngine<TData>): void {
    // Seed state immediately — critical when restoring a persisted path since
    // the engine is already running before the facade connects to it.
    const current = engine.snapshot();
    this._state$.next(current);
    this._stateSignal.set(current);

    this._unsubscribeFromEngine = engine.subscribe((event) => {
      this._events$.next(event);
      // Every event updates the snapshot: one that carries a snapshot (stateChanged,
      // resumed) is the engine's committed state, so it is used as is; for any
      // other event, now or added later, the engine is re-read. No event is ever
      // skipped. (Re-reading on every event would re-run the step's guards and
      // fieldErrors for nothing.)
      const snap = "snapshot" in event ? event.snapshot : engine.snapshot();
      this._state$.next(snap);
      this._stateSignal.set(snap);
    });
  }

  public ngOnDestroy(): void {
    this._unsubscribeFromEngine();
    this._events$.complete();
    this._state$.complete();
  }

  public start(path: PathDefinition<TData>, initialData: Partial<TData> = {}): Promise<void> {
    return this._engine.start(path, initialData);
  }

  /**
   * Tears down any active path (without firing lifecycle hooks) and immediately
   * restarts the root path with the `initialData` from the original `start()`
   * call. Takes no arguments; throws if the engine has never been started.
   * Use for "Start over" / retry flows without destroying and re-creating the
   * component that provides this facade.
   */
  public restart(): Promise<void> {
    return this._engine.restart();
  }

  /** Re-issues the navigation that set `snapshot().error`, from the start (guards and hooks run again). Increments `retryCount` on repeated failure. No-op when there is no pending error. */
  public retry(): Promise<void> {
    return this._engine.retry();
  }

  /** Pauses the path with intent to return. Emits `suspended`. All state is preserved. */
  public suspend(): Promise<void> {
    return this._engine.suspend();
  }

  /** Sub-paths carry their own data, so the definition is not tied to `TData`. */
  public startSubPath(
    path: PathDefinition,
    initialData: PathData = {},
    meta?: Record<string, unknown>
  ): Promise<void> {
    return this._engine.startSubPath(path, initialData, meta);
  }

  public next(): Promise<void> {
    return this._engine.next();
  }

  public previous(): Promise<void> {
    return this._engine.previous();
  }

  public cancel(): Promise<void> {
    return this._engine.cancel();
  }

  public setData<K extends string & keyof TData>(key: K, value: TData[K]): Promise<void> {
    return this._engine.setData(key, value);
  }

  /** Reset the current step's data to what it was when the step was entered.
   *  Useful for "Clear" or "Reset" buttons that undo changes within a step. */
  public resetStep(): Promise<void> {
    return this._engine.resetStep();
  }

  public goToStep(stepId: string, options?: { validateOnLeave?: boolean }): Promise<void> {
    return this._engine.goToStep(stepId, options);
  }

  /** Jump to a step by ID, checking the current step's canMoveNext (forward) or
   *  canMovePrevious (backward) guard first. Navigation is blocked if the guard
   *  returns false. Throws if the step ID does not exist. */
  public goToStepChecked(stepId: string, options?: { validateOnLeave?: boolean }): Promise<void> {
    return this._engine.goToStepChecked(stepId, options);
  }

  public validate(): void {
    this._engine.validate();
  }

  public snapshot(): PathSnapshot<TData> | null {
    return this._state$.getValue();
  }
}

// ---------------------------------------------------------------------------
// usePathContext() - Signal-based path access
// ---------------------------------------------------------------------------

/**
 * Return type of `usePathContext()`. Provides signal-based reactive access to the
 * path state and strongly-typed navigation actions. Mirrors React's `usePathContext()`
 * return type for consistency across adapters.
 */
/**
 * The `PathFacade` methods `usePathContext()` forwards: every public facade
 * method except engine plumbing (`adoptEngine`), the Angular lifecycle hook and
 * `snapshot()` (exposed as a signal instead). A type test enforces this list
 * against the facade, so the context cannot drift from it again.
 */
export type FacadeContextMethod =
  | "start"
  | "startSubPath"
  | "next"
  | "previous"
  | "cancel"
  | "setData"
  | "resetStep"
  | "goToStep"
  | "goToStepChecked"
  | "restart"
  | "retry"
  | "suspend"
  | "validate";

/**
 * What step components receive from `usePathContext()`: the facade's methods
 * (types picked from `PathFacade`, so signatures cannot drift), the snapshot
 * signal, the `services` object given to `<pw-shell>`, and the `showErrors`
 * signal (see `PathFacade.showErrors`).
 */
export type UsePathContextReturn<TData extends PathData = PathData, TServices = unknown> = Pick<
  PathFacade<TData>,
  FacadeContextMethod
> & {
  snapshot: Signal<PathSnapshot<TData> | null>;
  services: TServices;
  showErrors: Signal<boolean>;
};

/**
 * Access the nearest `PathFacade`'s path instance for use in Angular step components.
 * Requires `PathFacade` to be provided in the component's injector tree (either via
 * `providers: [PathFacade]` in the component or a parent component).
 *
 * **This is the recommended way to consume Pathwrite in Angular components** — it
 * provides the same ergonomic API as React's `usePathContext()` and Vue's `usePathContext()`.
 * No template references or manual facade injection needed.
 *
 * The optional generic `TData` narrows `snapshot().data` and `setData()` to your
 * data shape. It is a **type-level assertion**, not a runtime guarantee.
 *
 * @example
 * ```typescript
 * @Component({
 *   selector: 'app-contact-step',
 *   standalone: true,
 *   providers: [PathFacade],  // ← Provide at this component or a parent
 *   template: `
 *     @if (path.snapshot(); as s) {
 *       <div>Step: {{ s.stepTitle }}</div>
 *       <button (click)="path.next()">Next</button>
 *     }
 *   `
 * })
 * export class ContactStepComponent {
 *   protected readonly path = usePathContext<ContactData>();
 *
 *   updateName(name: string) {
 *     this.path.setData('name', name);
 *   }
 * }
 * ```
 *
 * @throws Error if PathFacade is not provided in the injector tree
 */
export function usePathContext<
  TData extends PathData = PathData,
  TServices = unknown,
>(): UsePathContextReturn<TData, TServices> {
  const facade = inject(PathFacade, { optional: true }) as PathFacade<TData> | null;

  if (!facade) {
    throw new Error(
      "usePathContext() requires PathFacade to be provided. " +
        "Add 'providers: [PathFacade]' to your component or a parent component."
    );
  }

  return {
    snapshot: facade.stateSignal,
    start: (path, initialData = {}) => facade.start(path, initialData),
    startSubPath: (path, initialData = {}, meta) => facade.startSubPath(path, initialData, meta),
    next: () => facade.next(),
    previous: () => facade.previous(),
    cancel: () => facade.cancel(),
    setData: (key, value) => facade.setData(key, value),
    resetStep: () => facade.resetStep(),
    goToStep: (stepId, options) => facade.goToStep(stepId, options),
    goToStepChecked: (stepId, options) => facade.goToStepChecked(stepId, options),
    restart: () => facade.restart(),
    retry: () => facade.retry(),
    suspend: () => facade.suspend(),
    validate: () => facade.validate(),
    services: facade.services as TServices,
    showErrors: facade.showErrors,
  };
}

// ---------------------------------------------------------------------------
// Forms integration
// ---------------------------------------------------------------------------

/**
 * Minimal interface describing what syncFormGroup needs from an Angular
 * FormGroup. Typed as a duck interface so that @angular/forms is not a
 * required import — any object with getRawValue() and valueChanges works.
 *
 * Angular's FormGroup satisfies this interface automatically.
 */
export interface FormGroupLike {
  /** Returns all control values including disabled ones (FormGroup.getRawValue()). */
  getRawValue(): Record<string, unknown>;
  /** Observable that emits whenever any control value changes. */
  readonly valueChanges: Observable<unknown>;
}

/**
 * Syncs every key of an Angular FormGroup to the path engine via setData.
 *
 * - Immediately writes getRawValue() to the facade so canMoveNext guards
 *   evaluate against the current form state on the very first snapshot.
 * - Subscribes to valueChanges and re-applies getRawValue() on every emission
 *   so disabled controls are always included.
 * - Guards against calling setData when no path is active, so it is safe to
 *   call syncFormGroup before or after facade.start().
 * - Returns a cleanup function that unsubscribes from the observable.
 *   Pass a DestroyRef to wire cleanup automatically to the component lifecycle.
 *
 * @example
 * ```typescript
 * export class MyStepComponent implements OnInit {
 *   private readonly facade = inject(PathFacade) as PathFacade<MyData>;
 *   protected readonly form = new FormGroup({
 *     name:  new FormControl('', Validators.required),
 *     email: new FormControl(''),
 *   });
 *
 *   ngOnInit() {
 *     syncFormGroup(this.facade, this.form, inject(DestroyRef));
 *   }
 * }
 * ```
 */
export function syncFormGroup<TData extends PathData = PathData>(
  facade: PathFacade<TData>,
  formGroup: FormGroupLike,
  destroyRef?: DestroyRef
): () => void {
  const baseFacade = facade as PathFacade<PathData>;

  function applyValues(): void {
    if (baseFacade.snapshot() === null) return; // no active path — nothing to sync
    for (const [key, value] of Object.entries(formGroup.getRawValue())) {
      void baseFacade.setData(key, value);
    }
  }

  // Write current form values immediately so guards see the initial state.
  applyValues();

  const subscription = formGroup.valueChanges.subscribe(() => applyValues());

  const cleanup = () => subscription.unsubscribe();
  destroyRef?.onDestroy(cleanup);
  return cleanup;
}

// Re-export core types for convenience (users don't need to import from @daltonr/pathwrite-core)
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
  ShellLabels,
  ShellLabelsProp,
  StepChoice,
  StepSummary,
} from "@daltonr/pathwrite-core";

export { PathEngine, confirmThenCancel } from "@daltonr/pathwrite-core";
