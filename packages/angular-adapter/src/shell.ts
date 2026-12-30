import {
  Component,
  Directive,
  TemplateRef,
  Input,
  Output,
  EventEmitter,
  ContentChild,
  ContentChildren,
  QueryList,
  OnInit,
  OnChanges,
  AfterViewChecked,
  OnDestroy,
  SimpleChanges,
  inject,
  Injector,
  ChangeDetectionStrategy,
  ChangeDetectorRef,
  ElementRef,
  signal,
} from "@angular/core";
import { AsyncPipe, NgClass, NgTemplateOutlet } from "@angular/common";
import { Subject } from "rxjs";
import { takeUntil } from "rxjs/operators";
import {
  PathData,
  PathDefinition,
  PathEngine,
  PathEvent,
  PathSnapshot,
  ProgressLayout,
  shellLabels,
  type ShellLabels,
  type ShellLabelsProp,
  CancelQuestion,
  cancelQuestionApplies,
  confirmThenCancel,
  createCancelPrompt,
  createFocusKeeper,
  nestedShellState,
  restoreNestedShell,
} from "@daltonr/pathwrite-core";
import { PathFacade } from "./index.js";

// ---------------------------------------------------------------------------
// PathShellActions
// ---------------------------------------------------------------------------

/**
 * Navigation actions passed as template context to custom `pwShellFooter`
 * templates. Mirrors what React's `renderFooter` and Vue's `#footer` slot
 * receive, using promises so it is consistent with the Angular facade.
 */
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

// ---------------------------------------------------------------------------
// PathStepDirective
// ---------------------------------------------------------------------------

/**
 * Structural directive that associates a template with a step, keyed
 * `"pathId:stepId"`. Used inside `<pw-shell>` to define the content of every
 * step the shell can show, including sub-path steps. For a StepChoice,
 * `stepId` is the selected inner step's id (`formId`).
 *
 * ```html
 * <!-- myPath.id === "signup" -->
 * <pw-shell [path]="myPath">
 *   <ng-template pwStep="signup:details"><app-details-form /></ng-template>
 *   <ng-template pwStep="signup:review"><app-review-panel /></ng-template>
 * </pw-shell>
 * ```
 */
@Directive({ selector: "[pwStep]", standalone: true })
export class PathStepDirective {
  @Input({ required: true, alias: "pwStep" }) key!: string;
  public constructor(public readonly templateRef: TemplateRef<unknown>) {}
}

// ---------------------------------------------------------------------------
// Contexts of the custom header, footer and completion templates
// ---------------------------------------------------------------------------

/**
 * What a custom header or completion template receives. `data` is `any`: a
 * template can neither be told the path's data type nor cast to it. For typed
 * data, render a component that calls `usePathContext<TData>()`.
 */
export interface PathShellTemplateContext {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- see above
  $implicit: PathSnapshot<any>;
}

/** What a custom footer template receives. */
export interface PathShellFooterTemplateContext extends PathShellTemplateContext {
  actions: PathShellActions;
}

// Each directive's `ngTemplateContextGuard` is how Angular learns the types of
// its template's `let-` variables. It is read by the compiler and never called.

// ---------------------------------------------------------------------------
// PathShellHeaderDirective
// ---------------------------------------------------------------------------

/**
 * Replaces the default progress header inside `<pw-shell>`.
 * The template receives the current `PathSnapshot` as the implicit context.
 *
 * ```html
 * <!-- myPath.id === "signup" -->
 * <pw-shell [path]="myPath">
 *   <ng-template pwShellHeader let-s>
 *     <my-custom-progress [snapshot]="s" />
 *   </ng-template>
 *   <ng-template pwStep="signup:details"><app-details-form /></ng-template>
 * </pw-shell>
 * ```
 */
@Directive({ selector: "[pwShellHeader]", standalone: true })
export class PathShellHeaderDirective {
  public constructor(public readonly templateRef: TemplateRef<PathShellTemplateContext>) {}

  static ngTemplateContextGuard(
    _directive: PathShellHeaderDirective,
    _context: unknown
  ): _context is PathShellTemplateContext {
    return true;
  }
}

// ---------------------------------------------------------------------------
// PathShellFooterDirective
// ---------------------------------------------------------------------------

/**
 * Replaces the default navigation footer inside `<pw-shell>`.
 * The template receives the current `PathSnapshot` as the implicit context
 * and a `actions` variable containing all navigation actions.
 *
 * ```html
 * <!-- myPath.id === "signup" -->
 * <pw-shell [path]="myPath">
 *   <ng-template pwShellFooter let-s let-actions="actions">
 *     <button (click)="actions.previous()" [disabled]="s.isFirstStep">Back</button>
 *     <button (click)="actions.next()" [disabled]="s.pending !== null">Next</button>
 *   </ng-template>
 *   <ng-template pwStep="signup:details"><app-details-form /></ng-template>
 * </pw-shell>
 * ```
 */
@Directive({ selector: "[pwShellFooter]", standalone: true })
export class PathShellFooterDirective {
  public constructor(public readonly templateRef: TemplateRef<PathShellFooterTemplateContext>) {}

  static ngTemplateContextGuard(
    _directive: PathShellFooterDirective,
    _context: unknown
  ): _context is PathShellFooterTemplateContext {
    return true;
  }
}

// ---------------------------------------------------------------------------
// PathShellCompletionDirective
// ---------------------------------------------------------------------------

/**
 * Replaces the default completion panel inside `<pw-shell>` when
 * `snapshot.status === "completed"` (`completionBehaviour: "stayOnFinal"`).
 * The template receives the current `PathSnapshot` as the implicit context.
 *
 * ```html
 * <!-- myPath.id === "signup" -->
 * <pw-shell [path]="myPath">
 *   <ng-template pwShellCompletion let-s>
 *     <my-completion-screen [data]="s.data" />
 *   </ng-template>
 *   <ng-template pwStep="signup:details"><app-details-form /></ng-template>
 * </pw-shell>
 * ```
 */
@Directive({ selector: "[pwShellCompletion]", standalone: true })
export class PathShellCompletionDirective {
  public constructor(public readonly templateRef: TemplateRef<PathShellTemplateContext>) {}

  static ngTemplateContextGuard(
    _directive: PathShellCompletionDirective,
    _context: unknown
  ): _context is PathShellTemplateContext {
    return true;
  }
}

// ---------------------------------------------------------------------------
// PathShellComponent
// ---------------------------------------------------------------------------

/**
 * Default UI shell component. Renders a progress indicator, step content,
 * and navigation buttons.
 *
 * ```html
 * <!-- myPath.id === "signup" -->
 * <pw-shell [path]="myPath" [initialData]="{ name: '' }" (complete)="onDone($event)">
 *   <ng-template pwStep="signup:details"><app-details-form /></ng-template>
 *   <ng-template pwStep="signup:review"><app-review-panel /></ng-template>
 * </pw-shell>
 * ```
 */
@Component({
  selector: "pw-shell",
  standalone: true,
  imports: [AsyncPipe, NgClass, NgTemplateOutlet],
  providers: [PathFacade],
  changeDetection: ChangeDetectionStrategy.Default,
  template: `
    @if (facade.state$ | async; as s) {
      <!-- Active path -->
      <div
        class="pw-shell"
        [ngClass]="progressLayout !== 'merged' ? 'pw-shell--progress-' + progressLayout : ''"
      >
        <!-- Root progress — persistent top-level bar visible during sub-paths. A custom
             header replaces the whole progress area, this bar included. -->
        @if (!effectiveHideProgress && !customHeader && s.rootProgress && progressLayout !== "activeOnly") {
          <div class="pw-shell__root-progress">
            <div class="pw-shell__steps" role="list">
              @for (step of s.rootProgress.steps; track step.id; let i = $index) {
                <div
                  class="pw-shell__step"
                  [ngClass]="'pw-shell__step--' + step.status"
                  role="listitem"
                  [attr.aria-current]="step.status === 'current' ? 'step' : null"
                >
                  <span class="pw-shell__step-dot">{{ step.status === "completed" ? "✓" : i + 1 }}</span>
                  <span class="pw-shell__step-label">{{ step.title ?? step.id }}</span>
                </div>
              }
            </div>
            <div class="pw-shell__track">
              <div class="pw-shell__track-fill" [style.width.%]="s.rootProgress.progress * 100"></div>
            </div>
          </div>
        }

        <!-- Header — custom or default progress indicator. hideProgress / layout="tabs"
             hide both; only the default one additionally hides for a single-step path. -->
        @if (!effectiveHideProgress) {
          @if (customHeader) {
            <ng-container
              *ngTemplateOutlet="customHeader.templateRef; context: { $implicit: s }"
            ></ng-container>
          } @else if ((s.stepCount > 1 || s.nestingLevel > 0) && progressLayout !== "rootOnly") {
            <div class="pw-shell__header">
              <div class="pw-shell__steps" role="list">
                @for (step of s.steps; track step.id; let i = $index) {
                  <div
                    class="pw-shell__step"
                    [ngClass]="'pw-shell__step--' + step.status"
                    role="listitem"
                    [attr.aria-current]="step.status === 'current' ? 'step' : null"
                  >
                    <span class="pw-shell__step-dot">{{ step.status === "completed" ? "✓" : i + 1 }}</span>
                    <span class="pw-shell__step-label">{{ step.title ?? step.id }}</span>
                  </div>
                }
              </div>
              <div class="pw-shell__track">
                <div class="pw-shell__track-fill" [style.width.%]="s.progress * 100"></div>
              </div>
            </div>
          }
        }

        @if (s.status === "completed") {
          <!-- Completion panel — shown when path finishes with stayOnFinal -->
          <div class="pw-shell__body">
            @if (customCompletion) {
              <ng-container
                *ngTemplateOutlet="customCompletion.templateRef; context: { $implicit: s }"
              ></ng-container>
            } @else {
              <div class="pw-shell__completion">
                <p class="pw-shell__completion-message">{{ text.allDone }}</p>
                <button type="button" class="pw-shell__completion-restart" (click)="facade.restart()">
                  {{ text.startOver }}
                </button>
              </div>
            }
          </div>
        } @else {
          <!-- Body — step content -->
          <div class="pw-shell__body" role="group" [attr.aria-label]="s.stepTitle ?? null">
            @for (stepDir of stepDirectives; track stepDir) {
              @if (stepDir.key === activeStepKey(s)) {
                <ng-container *ngTemplateOutlet="stepDir.templateRef; injector: shellInjector"></ng-container>
              }
            }
          </div>

          <!-- Validation messages — suppressed when validationDisplay="inline". The message is in an
               ng-container because text of its own line would gain a space after the label. -->
          @if (validationDisplay !== "inline" && facade.showErrors() && fieldEntries(s).length > 0) {
            <div role="alert">
              <ul class="pw-shell__validation">
                @for (entry of fieldEntries(s); track entry[0]) {
                  <li class="pw-shell__validation-item">
                    @if (entry[0] !== "_") {
                      <span class="pw-shell__validation-label">{{ text.fieldName(entry[0]) }}</span>
                    }
                    <ng-container>{{ entry[1] }}</ng-container>
                  </li>
                }
              </ul>
            </div>
          }

          <!-- Warning messages — non-blocking, shown immediately (no hasAttemptedNext gate).
               A polite live region is only read out if it was there before its content,
               so it is always present. Out of the flow while empty, to take no gap. -->
          @if (validationDisplay !== "inline") {
            <div role="status" [style.position]="warningEntries(s).length > 0 ? null : 'absolute'">
              @if (warningEntries(s).length > 0) {
                <ul class="pw-shell__warnings">
                  @for (entry of warningEntries(s); track entry[0]) {
                    <li class="pw-shell__warnings-item">
                      @if (entry[0] !== "_") {
                        <span class="pw-shell__warnings-label">{{ text.fieldName(entry[0]) }}</span>
                      }
                      <ng-container>{{ entry[1] }}</ng-container>
                    </li>
                  }
                </ul>
              }
            </div>
          }

          <!-- Blocking error — guard returned { allowed: false, reason } -->
          @if (validationDisplay !== "inline" && facade.showErrors() && s.blockingError) {
            <p class="pw-shell__blocking-error" role="alert">{{ s.blockingError }}</p>
          }

          @if (s.status === "error" && s.error) {
            <!-- Error panel — replaces footer when an async operation has failed -->
            <div class="pw-shell__error" role="alert">
              <div class="pw-shell__error-title">
                {{ s.error.retryCount >= 2 ? text.errorTitleRepeated : text.errorTitle }}
              </div>
              <div class="pw-shell__error-message">
                {{ text.errorMessage(s.error.phase) }}{{ s.error.message ? " " + s.error.message : "" }}
              </div>
              <div class="pw-shell__error-actions">
                <button type="button" class="pw-shell__btn pw-shell__btn--retry" (click)="facade.retry()">
                  {{ text.retry }}
                </button>
              </div>
            </div>
          } @else if (!effectiveHideFooter) {
            <!-- Footer — custom or default navigation buttons -->
            @if (customFooter) {
              <ng-container
                *ngTemplateOutlet="customFooter.templateRef; context: { $implicit: s, actions: shellActions }"
              ></ng-container>
            } @else {
              @if (askingAbout(s); as message) {
                <!-- Confirm panel — asks the path's confirmCancel question in place of the footer -->
                <div
                  class="pw-shell__confirm"
                  role="group"
                  [attr.aria-label]="message"
                  (keydown.escape)="keepOnEscape($event)"
                >
                  <p class="pw-shell__confirm-message">{{ message }}</p>
                  <div class="pw-shell__confirm-actions">
                    <button type="button" class="pw-shell__btn pw-shell__btn--keep" (click)="keep()">
                      {{ text.keep }}
                    </button>
                    <button
                      type="button"
                      class="pw-shell__btn pw-shell__btn--discard"
                      [disabled]="s.pending !== null"
                      (click)="prompt.answer(true)"
                    >
                      {{ text.discard }}
                    </button>
                  </div>
                </div>
              } @else {
                <div class="pw-shell__footer">
                  <div class="pw-shell__footer-left">
                    <!-- Form mode: Cancel on the left -->
                    @if (getResolvedLayout(s) === "form" && !hideCancel) {
                      <button
                        type="button"
                        class="pw-shell__btn pw-shell__btn--cancel"
                        [disabled]="s.pending !== null"
                        (click)="pressCancel()"
                      >
                        {{ text.cancel }}
                      </button>
                    }
                    <!-- Wizard mode: Back on the left -->
                    @if (getResolvedLayout(s) === "wizard" && !s.isFirstStep) {
                      <button
                        type="button"
                        class="pw-shell__btn pw-shell__btn--back"
                        [disabled]="s.pending !== null || !s.canMovePrevious"
                        (click)="facade.previous()"
                      >
                        {{ text.back }}
                      </button>
                    }
                  </div>
                  <div class="pw-shell__footer-right">
                    <!-- Wizard mode: Cancel on the right -->
                    @if (getResolvedLayout(s) === "wizard" && !hideCancel) {
                      <button
                        type="button"
                        class="pw-shell__btn pw-shell__btn--cancel"
                        [disabled]="s.pending !== null"
                        (click)="pressCancel()"
                      >
                        {{ text.cancel }}
                      </button>
                    }
                    <!-- Both modes: Submit on the right -->
                    <button
                      type="button"
                      class="pw-shell__btn pw-shell__btn--next"
                      [class.pw-shell__btn--loading]="s.pending !== null"
                      [disabled]="s.pending !== null"
                      (click)="facade.next()"
                    >
                      {{
                        s.pending !== null && text.loading
                          ? text.loading
                          : s.isLastStep && s.nestingLevel === 0
                            ? text.complete
                            : text.next
                      }}
                    </button>
                  </div>
                </div>
              }
            }
          }
        }
      </div>
    } @else {
      <!-- Empty state -->
      <div class="pw-shell">
        @if (!started) {
          <div class="pw-shell__empty">
            <p>{{ text.noActivePath }}</p>
            @if (!autoStart) {
              <button type="button" class="pw-shell__start-btn" (click)="doStart()">
                {{ text.start }}
              </button>
            }
          </div>
        }
      </div>
    }
  `,
})
export class PathShellComponent implements OnInit, OnChanges, AfterViewChecked, OnDestroy {
  /** The path definition to run. Required unless [engine] is provided. */
  @Input() path?: PathDefinition;
  /**
   * An externally-managed `PathEngine` to adopt — for example, the engine
   * returned by `restoreOrStart()` from `@daltonr/pathwrite-store`.
   *
   * When provided the shell skips `autoStart` and immediately reflects the
   * engine's current state. Gate the shell's existence on the engine being
   * ready using `@if (engine)` so the input is always non-null on mount:
   *
   * ```html
   * @if (engine) {
   *   <pw-shell [engine]="engine" [path]="myPath" ...></pw-shell>
   * }
   * ```
   */
  @Input() engine?: PathEngine;
  /** Initial data passed to the engine when the shell starts its path: not when it restores one under `restoreKey`. */
  @Input() initialData: PathData = {};
  /**
   * When set, this shell automatically saves its state into the nearest outer `pw-shell`'s
   * data under this key on every change, and restores from that stored state on remount.
   * No-op when used on a top-level shell with no outer `pw-shell` ancestor.
   *
   * The stored value is `{ data, serializedState }` (`RestoreKeyValue`): the inner path's
   * data, for the outer path to read, and the inner engine's `exportState()`, which a
   * remount restores from. When there is no usable stored state (none yet, a value written
   * before 0.13, or a path definition the state no longer fits), the shell starts its path
   * afresh from `initialData`.
   */
  @Input() restoreKey?: string;
  /** Start the path automatically on ngOnInit. Set to false to call doStart() manually. */
  @Input() autoStart = true;
  /**
   * Texts to use instead of the shell's own, for wording or translation. See {@link ShellLabels}.
   * A function gives different ones for each path or step: it is called with the snapshot,
   * or `null` while no path is running.
   */
  @Input() labels?: ShellLabelsProp;
  // Read many times in each check of the template, so worked out again only
  // when the labels or the snapshot are new.
  private resolved?: { labels?: ShellLabelsProp; snapshot: PathSnapshot | null; text: ShellLabels };
  protected get text(): ShellLabels {
    const { labels, resolved } = this;
    const snapshot = this.facade.snapshot();
    if (resolved && resolved.labels === labels && resolved.snapshot === snapshot) return resolved.text;
    const text = shellLabels(labels, snapshot);
    this.resolved = { labels, snapshot, text };
    return text;
  }
  /**
   * How to ask before the Cancel button cancels a path that has a
   * `confirmCancel` question. Only `true` cancels. By default the shell asks
   * in a panel in place of its footer; supply this to use a dialog of your
   * own. Not used for a `cancel` you call yourself.
   */
  @Input() confirm?: (message: string, snapshot: PathSnapshot) => boolean | Promise<boolean>;
  /** Hide the Cancel button entirely. */
  @Input() hideCancel = false;
  /** Hide the step progress indicator in the header. Also hidden automatically when the path has only one step. */
  @Input() hideProgress = false;
  /** Hide the footer (navigation buttons). The error panel is still shown on async failure regardless of this input. */
  @Input() hideFooter = false;
  /** While true, the shell and its steps show errors (`usePathContext().showErrors()`) before the user attempts Next. Useful when this shell is nested inside a step of an outer shell: bind to the outer snapshot's `hasAttemptedNext`. It does not touch the engine. */
  @Input() validateWhen = false;
  /**
   * Arbitrary services object made available to all step components via
   * `usePathContext<TData, TServices>().services`. Pass API clients, feature
   * flags, or any shared dependency without prop-drilling through each step.
   */
  @Input() services: unknown = null;
  /**
   * Shell layout mode:
   * - "auto" (default): Uses "form" for single-step top-level paths, "wizard" otherwise.
   * - "wizard": Progress header + Back button on left, Cancel and Submit together on right.
   * - "form": Progress header + Cancel on left, Submit alone on right. Back button never shown.
   * - "tabs": No progress header, no footer. Use for tabbed interfaces with a custom tab bar inside the step body.
   */
  @Input() layout: "wizard" | "form" | "auto" | "tabs" = "auto";
  /**
   * Controls whether the shell renders its auto-generated field-error summary box.
   * - `"summary"` (default): Shell renders the labeled error list below the step body.
   * - `"inline"`: Suppress the summary — handle errors inside the step template instead.
   * - `"both"`: Render the shell summary AND whatever the step template renders.
   */
  @Input() validationDisplay: "summary" | "inline" | "both" = "summary";
  /**
   * Controls how progress bars are arranged when a sub-path is active.
   * - "merged" (default): Root and sub-path bars in one card.
   * - "split": Root and sub-path bars as separate cards.
   * - "rootOnly": Only the root bar — sub-path bar hidden.
   * - "activeOnly": Only the active (sub-path) bar — root bar hidden.
   */
  @Input() progressLayout: ProgressLayout = "merged";

  @Output() complete = new EventEmitter<PathData>();
  @Output() cancel = new EventEmitter<PathData>();
  @Output() event = new EventEmitter<PathEvent>();

  @ContentChildren(PathStepDirective) stepDirectives!: QueryList<PathStepDirective>;

  /**
   * The `pwStep` key that renders the current step: `pathId:stepId`, where a
   * StepChoice contributes its selected inner step's id (`formId`).
   */
  protected activeStepKey(s: PathSnapshot): string {
    return `${s.pathId}:${s.formId ?? s.stepId}`;
  }
  @ContentChild(PathShellHeaderDirective) customHeader?: PathShellHeaderDirective;
  @ContentChild(PathShellFooterDirective) customFooter?: PathShellFooterDirective;
  @ContentChild(PathShellCompletionDirective) customCompletion?: PathShellCompletionDirective;

  public readonly facade = inject(PathFacade);
  /** The shell's own component-level injector. Passed to ngTemplateOutlet so that
   *  step components can resolve PathFacade (provided by this shell) via inject(). */
  protected readonly shellInjector = inject(Injector);
  /** Outer shell's PathFacade — present when this shell is nested inside another pw-shell. */
  private readonly outerFacade = inject(PathFacade, { skipSelf: true, optional: true });
  public started = false;

  /** Navigation actions passed to custom `pwShellFooter` templates. */
  protected readonly shellActions: PathShellActions = {
    next: () => this.facade.next(),
    previous: () => this.facade.previous(),
    cancel: () => this.facade.cancel(),
    goToStep: (id, options) => this.facade.goToStep(id, options),
    goToStepChecked: (id, options) => this.facade.goToStepChecked(id, options),
    setData: (key, value) => this.facade.setData(key, value),
    restart: () => this.facade.restart(),
    retry: () => this.facade.retry(),
    suspend: () => this.facade.suspend(),
  };

  private readonly destroy$ = new Subject<void>();

  /** The question shown in place of the footer when Cancel needs confirming. */
  private readonly question = signal<CancelQuestion | null>(null);
  protected readonly prompt = createCancelPrompt((q) => this.question.set(q));
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly changeDetector = inject(ChangeDetectorRef);

  /** A move disables or replaces the button that was pressed, which loses focus. */
  private readonly focusKeeper = createFocusKeeper();

  public ngAfterViewChecked(): void {
    const root = this.host.nativeElement.querySelector<HTMLElement>(":scope > .pw-shell");
    this.focusKeeper.update(root, this.facade.snapshot());
  }

  /** The question to ask in place of the footer, if there is one for this snapshot. */
  protected askingAbout(s: PathSnapshot): string | null {
    const question = this.question();
    return cancelQuestionApplies(question, s) ? question.message : null;
  }

  /** The app's own cancels stay direct; only the shell's Cancel buttons ask. */
  protected async pressCancel(): Promise<void> {
    const done = confirmThenCancel(this.facade.engine, this.confirm ?? this.prompt.ask);
    // Focus moves to Keep, the harmless choice.
    if (this.question()) this.focusButton("keep");
    await done;
  }

  protected keep(): void {
    this.prompt.answer(false);
    this.focusButton("cancel");
  }

  protected keepOnEscape(event: Event): void {
    // Not also for a dialog around the shell.
    event.preventDefault();
    event.stopPropagation();
    this.keep();
  }

  /** Draws the panel or footer now, and focuses one of its buttons. */
  private focusButton(button: "keep" | "cancel"): void {
    this.changeDetector.detectChanges();
    // Not a button of a shell nested in the step.
    this.host.nativeElement
      .querySelector<HTMLElement>(
        `:scope > .pw-shell > :is(.pw-shell__confirm, .pw-shell__footer) .pw-shell__btn--${button}`
      )
      ?.focus();
  }

  public ngOnChanges(changes: SimpleChanges): void {
    if (changes["engine"] && this.engine) {
      this.facade.adoptEngine(this.engine);
      this.prompt.update(this.facade.snapshot());
    }
    if (changes["validateWhen"]) {
      this.facade.validateWhen.set(this.validateWhen);
    }
    if (changes["services"]) {
      this.facade.services = this.services;
    }
  }

  public ngOnInit(): void {
    this.facade.services = this.services;
    this.facade.events$.pipe(takeUntil(this.destroy$)).subscribe((event) => {
      this.prompt.update(this.facade.snapshot());
      this.event.emit(event);
      if (event.type === "completed") this.complete.emit(event.data);
      if (event.type === "cancelled") this.cancel.emit(event.data);
      // Back to the empty state ("No active path.") once the path is gone —
      // after a cancel, or a "dismiss" completion. `started` otherwise keeps
      // the empty state hidden during the async start.
      if (event.type === "cancelled" || (event.type === "completed" && !this.facade.snapshot())) {
        this.started = false;
      }
      if (this.restoreKey && this.outerFacade) {
        const state = nestedShellState(event, this.facade.engine, this.path);
        if (state) void this.outerFacade.setData(this.restoreKey, state);
      }
    });

    if (this.autoStart && !this.engine) {
      if (!this.restoreFromStoredState()) this.doStart();
    }
  }

  /**
   * When remounting under `restoreKey`, rebuild the inner engine from the state the
   * previous instance exported, instead of starting the path and jumping to the step
   * (which re-ran onEnter/onLeave and lost attempted / visited state). Returns false
   * when there is nothing usable to restore from, so the caller starts normally.
   */
  private restoreFromStoredState(): boolean {
    if (!this.restoreKey || !this.outerFacade || !this.path) return false;
    const engine = restoreNestedShell(this.path, this.outerFacade.snapshot()?.data[this.restoreKey]);
    if (!engine) return false;
    this.facade.adoptEngine(engine);
    this.started = true;
    return true;
  }

  public ngOnDestroy(): void {
    this.prompt.answer(false);
    this.focusKeeper.stop();
    this.destroy$.next();
    this.destroy$.complete();
  }

  public doStart(): void {
    if (!this.path) throw new Error("[pw-shell] [path] is required when no [engine] is provided");
    this.started = true;
    void this.facade.start(this.path, this.initialData);
  }

  /**
   * Restart the active path from step 1 with the original `initialData`,
   * without unmounting the shell. Call this via a `#shell` template reference:
   *
   * ```html
   * <pw-shell #shell [path]="myPath" ...></pw-shell>
   * <button (click)="shell.restart()">Try Again</button>
   * ```
   */
  public restart(): Promise<void> {
    return this.facade.restart();
  }

  /**
   * `Object.entries()` of a snapshot's `fieldErrors` / `fieldWarnings`, memoised
   * on the identity of that object. The template reads these on every
   * change-detection pass; without the cache each pass would allocate a fresh
   * array of fresh tuples. The engine builds a new messages object per snapshot,
   * so a new snapshot naturally yields new entries. Keyed weakly so old
   * snapshots are not retained by the shell.
   */
  private readonly entriesCache = new WeakMap<Record<string, string>, [string, string][]>();

  private entriesOf(messages: Record<string, string>): [string, string][] {
    let entries = this.entriesCache.get(messages);
    if (!entries) {
      entries = Object.entries(messages);
      this.entriesCache.set(messages, entries);
    }
    return entries;
  }

  /** Entries of `s.fieldErrors` for use in `@for` — stable per snapshot. */
  protected fieldEntries(s: PathSnapshot): [string, string][] {
    return this.entriesOf(s.fieldErrors);
  }

  /** Entries of `s.fieldWarnings` for use in `@for` — stable per snapshot. */
  protected warningEntries(s: PathSnapshot): [string, string][] {
    return this.entriesOf(s.fieldWarnings);
  }

  get effectiveHideProgress(): boolean {
    return this.hideProgress || this.layout === "tabs";
  }
  get effectiveHideFooter(): boolean {
    return this.hideFooter || this.layout === "tabs";
  }

  /** Resolves "auto"/"tabs" layout to "wizard" or "form" for footer button arrangement. */
  protected getResolvedLayout(s: PathSnapshot): "wizard" | "form" {
    return this.layout === "auto" || this.layout === "tabs"
      ? s.stepCount === 1 && s.nestingLevel === 0
        ? "form"
        : "wizard"
      : this.layout;
  }
}
