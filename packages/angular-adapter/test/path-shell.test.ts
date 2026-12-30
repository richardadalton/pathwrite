// @vitest-environment jsdom
import "zone.js";
import "zone.js/testing";
import "@angular/compiler";
import { afterEach, beforeAll, describe, expect, it } from "vitest";
import { ChangeDetectorRef, Component, TemplateRef } from "@angular/core";
import { TestBed } from "@angular/core/testing";
import { By } from "@angular/platform-browser";
import {
  BrowserDynamicTestingModule,
  platformBrowserDynamicTesting,
} from "@angular/platform-browser-dynamic/testing";
import type { PathDefinition, RestoreKeyValue } from "@daltonr/pathwrite-core";
import { PathEngine } from "@daltonr/pathwrite-core";
import { PathShellComponent, PathStepDirective, PathShellHeaderDirective } from "../src/shell";
import { usePathContext } from "../src/index";

beforeAll(() => {
  // vitest compiles TypeScript with esbuild, which emits no decorator
  // metadata, so Angular's JIT compiler cannot see constructor parameter
  // types. The shell component uses inject() and needs nothing; the pwStep
  // directive takes TemplateRef through its constructor, so give JIT the
  // same ctorParameters hint the AOT compiler would have written.
  (PathStepDirective as any).ctorParameters = () => [{ type: TemplateRef }];
  (PathShellHeaderDirective as any).ctorParameters = () => [{ type: TemplateRef }];
  TestBed.initTestEnvironment(BrowserDynamicTestingModule, platformBrowserDynamicTesting(), {
    teardown: { destroyAfterEach: true },
  });
});
afterEach(() => TestBed.resetTestingModule());

const tick = () => new Promise((r) => setTimeout(r, 0));

// ---------------------------------------------------------------------------
// validateWhen already true at mount (review finding A3)
// ---------------------------------------------------------------------------

describe("PathShell (Angular) — validateWhen true at mount", () => {
  it("shows the validation summary straight after mounting", async () => {
    const path: PathDefinition = {
      id: "p",
      steps: [
        { id: "step-a", title: "Step A", fieldErrors: () => ({ name: "Required" }) },
        { id: "step-b", title: "Step B" },
      ],
    };

    @Component({
      standalone: true,
      imports: [PathShellComponent, PathStepDirective],
      template: `
        <pw-shell [path]="path" [validateWhen]="true" validationDisplay="summary">
          <ng-template pwStep="p:step-a"><div class="step-a">A</div></ng-template>
          <ng-template pwStep="p:step-b"><div class="step-b">B</div></ng-template>
        </pw-shell>
      `,
    })
    class Host {
      path = path;
    }

    const fixture = TestBed.createComponent(Host);
    fixture.detectChanges();
    await tick();
    await tick();
    fixture.detectChanges();

    const el: HTMLElement = fixture.nativeElement;
    expect(el.querySelector(".step-a")).not.toBeNull();
    expect(el.querySelector(".pw-shell__validation")).not.toBeNull();
    expect(el.textContent).toContain("Required");
  });
});

// validateWhen is a render input (N6): the shell passes it to its step
// components as usePathContext().showErrors and reads it for its own summary.
// It never calls validate(), so nothing depends on when the engine starts.
describe("PathShell (Angular) — validateWhen is a render input", () => {
  const formPath: PathDefinition = {
    id: "p",
    steps: [
      { id: "step-a", title: "Step A", fieldErrors: () => ({ name: "Required" }) },
      { id: "step-b", title: "Step B" },
    ],
  };

  @Component({
    standalone: true,
    selector: "show-errors-step",
    template: `<div data-testid="show">{{ ctx.showErrors() }}</div>`,
  })
  class ShowErrorsStep {
    protected readonly ctx = usePathContext();
  }

  async function mountForm(validateWhen: boolean, engine: PathEngine | null = null) {
    @Component({
      standalone: true,
      imports: [PathShellComponent, PathStepDirective, ShowErrorsStep],
      template: `
        <pw-shell [path]="path" [engine]="engine" [validateWhen]="vw" validationDisplay="summary">
          <ng-template pwStep="p:step-a"><show-errors-step /></ng-template>
          <ng-template pwStep="p:step-b"><div class="step-b">B</div></ng-template>
        </pw-shell>
      `,
    })
    class Host {
      path = formPath;
      engine: PathEngine | null = engine;
      vw = validateWhen;
    }
    const fixture = TestBed.createComponent(Host);
    const settle = async () => {
      for (let i = 0; i < 3; i++) {
        fixture.detectChanges();
        await tick();
      }
      fixture.detectChanges();
    };
    await settle();
    const el: HTMLElement = fixture.nativeElement;
    const show = () => el.querySelector('[data-testid="show"]')?.textContent;
    return { fixture, settle, el, show };
  }

  it("shows errors on an engine started after mount, without touching the engine", async () => {
    const engine = new PathEngine();
    const { settle, el, show } = await mountForm(true, engine);
    await engine.start(formPath);
    await settle();

    expect(el.textContent).toContain("Required");
    expect(show()).toBe("true");
    expect(engine.snapshot()!.hasValidated).toBe(false);
  });

  it("hides the errors again when validateWhen goes false", async () => {
    const { fixture, settle, el, show } = await mountForm(true);
    expect(el.textContent).toContain("Required");

    fixture.componentInstance.vw = false;
    // Without Zone.js, the default since Angular 21, a changed field has to be announced.
    fixture.componentRef.injector.get(ChangeDetectorRef).markForCheck();
    await settle();
    expect(el.textContent).not.toContain("Required");
    expect(show()).toBe("false");
  });

  it("shows errors once the user attempts Next, with validateWhen false", async () => {
    const { settle, el, show } = await mountForm(false);
    expect(show()).toBe("false");
    (el.querySelector(".pw-shell__btn--next") as HTMLButtonElement).click();
    await settle();
    expect(show()).toBe("true");
    expect(el.textContent).toContain("Required");
  });
});

// ---------------------------------------------------------------------------
// Step template keys — `pathId:stepId`, a StepChoice keyed by its inner step
// ---------------------------------------------------------------------------

describe("PathShell (Angular) — StepChoice content lookup", () => {
  const choicePath: PathDefinition = {
    id: "choice",
    steps: [
      {
        id: "type",
        select: () => "type-b",
        steps: [{ id: "type-a" }, { id: "type-b" }],
      },
      { id: "done" },
    ],
  };

  async function mount(template: string): Promise<HTMLElement> {
    @Component({ standalone: true, imports: [PathShellComponent, PathStepDirective], template })
    class Host {
      path = choicePath;
    }
    const fixture = TestBed.createComponent(Host);
    fixture.detectChanges();
    await tick();
    await tick();
    fixture.detectChanges();
    return fixture.nativeElement;
  }

  it("renders the selected inner step's template, not one keyed by the choice's own id", async () => {
    const el = await mount(`
      <pw-shell [path]="path">
        <ng-template pwStep="choice:type"><div class="by-choice">Choice content</div></ng-template>
        <ng-template pwStep="choice:type-b"><div class="by-inner">Inner B</div></ng-template>
        <ng-template pwStep="choice:done"><div>Done</div></ng-template>
      </pw-shell>
    `);
    expect(el.querySelector(".by-inner")).not.toBeNull();
    expect(el.querySelector(".by-choice")).toBeNull();
  });
});

describe("PathShell (Angular) — parent and sub-path sharing a step id", () => {
  it("renders each path's own template for the shared step id", async () => {
    const parent: PathDefinition = { id: "parent", steps: [{ id: "details" }, { id: "review" }] };
    const sub: PathDefinition = { id: "sub", steps: [{ id: "details" }] };

    @Component({
      standalone: true,
      imports: [PathShellComponent, PathStepDirective],
      template: `
        <pw-shell [path]="path">
          <ng-template pwStep="parent:details"><div class="parent-details">Parent</div></ng-template>
          <ng-template pwStep="parent:review"><div>Review</div></ng-template>
          <ng-template pwStep="sub:details"><div class="sub-details">Sub</div></ng-template>
        </pw-shell>
      `,
    })
    class Host {
      path = parent;
    }
    const fixture = TestBed.createComponent(Host);
    const settle = async () => {
      for (let i = 0; i < 4; i++) {
        fixture.detectChanges();
        await tick();
      }
      fixture.detectChanges();
    };
    await settle();
    const el: HTMLElement = fixture.nativeElement;
    const shell = fixture.debugElement.query(By.directive(PathShellComponent))
      .componentInstance as PathShellComponent;
    expect(el.querySelector(".parent-details")).not.toBeNull();

    await shell.facade.startSubPath(sub);
    await settle();
    expect(el.querySelector(".sub-details")).not.toBeNull();
    expect(el.querySelector(".parent-details")).toBeNull();

    await shell.facade.cancel();
    await settle();
    expect(el.querySelector(".parent-details")).not.toBeNull();
    expect(el.querySelector(".sub-details")).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// Custom header visibility (review finding A7)
// ---------------------------------------------------------------------------

describe("PathShell (Angular) — custom header visibility", () => {
  const multi: PathDefinition = { id: "m", steps: [{ id: "a" }, { id: "b" }, { id: "c" }] };
  const single: PathDefinition = { id: "s", steps: [{ id: "only" }] };

  async function mount(path: PathDefinition, shellAttrs: string): Promise<HTMLElement> {
    @Component({
      standalone: true,
      imports: [PathShellComponent, PathStepDirective, PathShellHeaderDirective],
      template: `
        <pw-shell [path]="path" ${shellAttrs}>
          <ng-template pwShellHeader let-s
            ><div class="custom-header">Step {{ s.stepIndex + 1 }}</div></ng-template
          >
          <ng-template pwStep="m:a"><div>A</div></ng-template>
          <ng-template pwStep="m:b"><div>B</div></ng-template>
          <ng-template pwStep="m:c"><div>C</div></ng-template>
          <ng-template pwStep="s:only"><div>Only</div></ng-template>
        </pw-shell>
      `,
    })
    class Host {
      path = path;
    }
    const fixture = TestBed.createComponent(Host);
    fixture.detectChanges();
    await tick();
    await tick();
    fixture.detectChanges();
    return fixture.nativeElement;
  }

  it("hides a custom header when hideProgress is set", async () => {
    const el = await mount(multi, `[hideProgress]="true"`);
    expect(el.querySelector(".custom-header")).toBeNull();
  });

  it('hides a custom header under layout="tabs"', async () => {
    const el = await mount(multi, `layout="tabs"`);
    expect(el.querySelector(".custom-header")).toBeNull();
  });

  it("renders a custom header for a single-step path", async () => {
    const el = await mount(single, ``);
    expect(el.querySelector(".custom-header")).not.toBeNull();
  });
});

// ---------------------------------------------------------------------------
// restoreKey — remount restores without re-running hooks or losing state
// ---------------------------------------------------------------------------

describe("PathShell (Angular) — restoreKey remount fidelity", () => {
  it("a remounted inner shell resumes where it was: no hooks re-fire, attempted state survives", async () => {
    const calls = { enterA: 0, leaveA: 0, enterB: 0 };
    const inner: PathDefinition = {
      id: "inner",
      steps: [
        {
          id: "inner-a",
          onEnter: () => {
            calls.enterA++;
          },
          onLeave: () => {
            calls.leaveA++;
          },
        },
        {
          id: "inner-b",
          onEnter: () => {
            calls.enterB++;
          },
          fieldErrors: ({ data }) => (data.city ? {} : { city: "City required" }),
        },
      ],
    };
    const outer: PathDefinition = { id: "outer", steps: [{ id: "host" }, { id: "after" }] };

    @Component({
      standalone: true,
      imports: [PathShellComponent, PathStepDirective],
      template: `
        <pw-shell [path]="outer" [labels]="{ next: 'OuterNext', back: 'OuterBack' }">
          <ng-template pwStep="outer:host">
            <pw-shell
              [path]="inner"
              restoreKey="inner"
              validationDisplay="summary"
              [labels]="{ next: 'InnerNext', complete: 'InnerComplete' }"
            >
              <ng-template pwStep="inner:inner-a"><div class="inner-a">Inner Content A</div></ng-template>
              <ng-template pwStep="inner:inner-b"><div class="inner-b">Inner Content B</div></ng-template>
            </pw-shell>
          </ng-template>
          <ng-template pwStep="outer:after"><div class="after">After</div></ng-template>
        </pw-shell>
      `,
    })
    class Host {
      outer = outer;
      inner = inner;
    }

    const fixture = TestBed.createComponent(Host);
    // Nested shells start asynchronously one inside the other: give the inner
    // start a few turns and re-run change detection between them.
    const settle = async () => {
      for (let i = 0; i < 4; i++) {
        fixture.detectChanges();
        await tick();
      }
      fixture.detectChanges();
    };
    await settle();
    const el: HTMLElement = fixture.nativeElement;
    const click = async (label: string) => {
      const btn = Array.from(el.querySelectorAll("button")).find((b) => b.textContent?.trim() === label);
      expect(btn, `button "${label}"`).toBeDefined();
      (btn as HTMLButtonElement).click();
      await settle();
    };
    expect(calls.enterA).toBe(1);

    await click("InnerNext");
    expect(el.querySelector(".inner-b")).not.toBeNull();
    await click("InnerComplete");
    expect(el.textContent).toContain("City required");

    await click("OuterNext");
    expect(el.querySelector(".after")).not.toBeNull();
    expect(el.querySelector(".inner-b")).toBeNull();
    await click("OuterBack");

    expect(el.querySelector(".inner-b")).not.toBeNull();
    expect(el.textContent).toContain("City required");
    expect(calls).toEqual({ enterA: 1, leaveA: 1, enterB: 1 });
  });

  // The value under restoreKey is { data, serializedState } (N7).
  const twoTabs: PathDefinition = { id: "inner", steps: [{ id: "inner-a" }, { id: "inner-b" }] };
  const outerOne: PathDefinition = { id: "outer", steps: [{ id: "host" }] };

  @Component({
    standalone: true,
    selector: "city-step",
    template: `<div class="city">Inner Content A {{ ctx.snapshot()?.data?.["city"] }}</div>`,
  })
  class CityStep {
    protected readonly ctx = usePathContext();
  }

  async function mountNested(outerData: Record<string, unknown>) {
    @Component({
      standalone: true,
      imports: [PathShellComponent, PathStepDirective, CityStep],
      template: `
        <pw-shell #outerShell [path]="outer" [initialData]="outerData" [hideFooter]="true">
          <ng-template pwStep="outer:host">
            <pw-shell
              [path]="inner"
              restoreKey="inner"
              [initialData]="innerData"
              [labels]="{ next: 'InnerNext' }"
            >
              <ng-template pwStep="inner:inner-a"><city-step /></ng-template>
              <ng-template pwStep="inner:inner-b"><div class="inner-b">Inner Content B</div></ng-template>
            </pw-shell>
          </ng-template>
        </pw-shell>
      `,
    })
    class Host {
      outer = outerOne;
      inner = twoTabs;
      outerData = outerData;
      innerData = { city: "Fresh" };
    }
    const fixture = TestBed.createComponent(Host);
    const settle = async () => {
      for (let i = 0; i < 4; i++) {
        fixture.detectChanges();
        await tick();
      }
      fixture.detectChanges();
    };
    await settle();
    const el: HTMLElement = fixture.nativeElement;
    const outerShell = fixture.debugElement.queryAll(By.directive(PathShellComponent))[0]
      .componentInstance as PathShellComponent;
    const outerSnapshot = () => outerShell.facade.snapshot();
    return { el, settle, outerSnapshot, stored: () => outerSnapshot()?.data["inner"] as RestoreKeyValue };
  }

  it("stores only the inner data and its serialized state under restoreKey, which is not an edit of the outer step", async () => {
    const { el, settle, outerSnapshot, stored } = await mountNested({});
    const next = Array.from(el.querySelectorAll("button")).find((b) => b.textContent?.trim() === "InnerNext");
    (next as HTMLButtonElement).click();
    await settle();
    expect(el.querySelector(".inner-b")).not.toBeNull();
    expect(Object.keys(stored()).sort()).toEqual(["data", "serializedState"]);
    expect(stored().data).toEqual({ city: "Fresh" });
    expect(stored().serializedState.currentStepId).toBe("inner-b");
    expect(outerSnapshot()?.isDirty).toBe(false);
  });

  it("starts the inner path fresh from a stored value without serializedState (written before 0.13)", async () => {
    const legacyEngine = new PathEngine();
    await legacyEngine.start(twoTabs, { city: "Old" });
    await legacyEngine.next();
    const { el } = await mountNested({ inner: legacyEngine.snapshot() });
    expect(el.textContent).toContain("Inner Content A Fresh");
    expect(el.querySelector(".inner-b")).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// A late engine input is adopted (Angular already did this via ngOnChanges — pinned by a test)
// ---------------------------------------------------------------------------

describe("PathShell (Angular) — late engine input", () => {
  it("shows the empty state until the engine arrives, then renders and drives that engine", async () => {
    const started = new PathEngine();
    await started.start({ id: "late", steps: [{ id: "a" }, { id: "b" }] }, { name: "restored" });

    @Component({
      standalone: true,
      imports: [PathShellComponent, PathStepDirective],
      template: `
        <pw-shell [path]="path" [autoStart]="false" [engine]="engine">
          <ng-template pwStep="late:a"><div class="a">Content A</div></ng-template>
          <ng-template pwStep="late:b"><div class="b">Content B</div></ng-template>
        </pw-shell>
      `,
    })
    class Host {
      path: PathDefinition = { id: "late", steps: [{ id: "a" }, { id: "b" }] };
      engine?: PathEngine;
    }
    const fixture = TestBed.createComponent(Host);
    const settle = async () => {
      for (let i = 0; i < 4; i++) {
        fixture.detectChanges();
        await tick();
      }
      fixture.detectChanges();
    };
    await settle();
    const el: HTMLElement = fixture.nativeElement;
    expect(el.querySelector(".a")).toBeNull();

    fixture.componentInstance.engine = started;
    // Without Zone.js, the default since Angular 21, a changed field has to be announced.
    fixture.componentRef.injector.get(ChangeDetectorRef).markForCheck();
    await settle();
    expect(el.querySelector(".a")).not.toBeNull();

    (el.querySelector(".pw-shell__btn--next") as HTMLButtonElement).click();
    await settle();
    expect(started.snapshot()?.stepId).toBe("b");
    expect(el.querySelector(".b")).not.toBeNull();
  });
});

// ---------------------------------------------------------------------------
// Empty state after cancel; completion panel inside the body (review: Angular drift)
// ---------------------------------------------------------------------------

describe("PathShell (Angular) — empty state and completion markup", () => {
  async function mountTwoSteps() {
    @Component({
      standalone: true,
      imports: [PathShellComponent, PathStepDirective],
      template: `
        <pw-shell [path]="path">
          <ng-template pwStep="m:a"><div class="a">A</div></ng-template>
          <ng-template pwStep="m:b"><div class="b">B</div></ng-template>
        </pw-shell>
      `,
    })
    class Host {
      path: PathDefinition = { id: "m", steps: [{ id: "a" }, { id: "b" }] };
    }
    const fixture = TestBed.createComponent(Host);
    const settle = async () => {
      for (let i = 0; i < 4; i++) {
        fixture.detectChanges();
        await tick();
      }
      fixture.detectChanges();
    };
    await settle();
    return { el: fixture.nativeElement as HTMLElement, settle };
  }

  it('shows "No active path." after the path is cancelled, like the other shells', async () => {
    const { el, settle } = await mountTwoSteps();
    expect(el.querySelector(".a")).not.toBeNull();
    (el.querySelector(".pw-shell__btn--cancel") as HTMLButtonElement).click();
    await settle();
    expect(el.querySelector(".a")).toBeNull();
    expect(el.textContent).toContain("No active path.");
  });

  it("wraps the completion panel in .pw-shell__body", async () => {
    const { el, settle } = await mountTwoSteps();
    (el.querySelector(".pw-shell__btn--next") as HTMLButtonElement).click();
    await settle();
    (el.querySelector(".pw-shell__btn--next") as HTMLButtonElement).click();
    await settle();
    expect(el.querySelector(".pw-shell__body .pw-shell__completion")).not.toBeNull();
  });
});

// ---------------------------------------------------------------------------
// Validation / warning rows — memoised entries, DOM rows tracked by field key
// ---------------------------------------------------------------------------

describe("PathShell (Angular) — validation and warning row stability", () => {
  const path: PathDefinition = {
    id: "stable",
    steps: [
      {
        id: "form",
        fieldErrors: ({ data }) => {
          const errors: Record<string, string> = {};
          if (!data.name) errors.name = "Name required";
          if (!data.email) errors.email = "Email required";
          if (data.email === "bad") errors.email = "Email invalid";
          return errors;
        },
        fieldWarnings: ({ data }) => {
          const warnings: Record<string, string> = {};
          if (!data.nickname) warnings.nickname = "Nickname recommended";
          if (data.nickname === "long") warnings.nickname = "Nickname is long";
          return warnings;
        },
      },
      { id: "done" },
    ],
  };

  async function mount() {
    @Component({
      standalone: true,
      imports: [PathShellComponent, PathStepDirective],
      template: `
        <pw-shell [path]="path" [validateWhen]="true" validationDisplay="summary">
          <ng-template pwStep="stable:form"><div class="form">Form</div></ng-template>
          <ng-template pwStep="stable:done"><div class="done">Done</div></ng-template>
        </pw-shell>
      `,
    })
    class Host {
      path = path;
    }
    const fixture = TestBed.createComponent(Host);
    const settle = async () => {
      for (let i = 0; i < 4; i++) {
        fixture.detectChanges();
        await tick();
      }
      fixture.detectChanges();
    };
    await settle();
    const shell = fixture.debugElement.query(By.directive(PathShellComponent))
      .componentInstance as PathShellComponent;
    return { fixture, settle, shell: shell as any, el: fixture.nativeElement as HTMLElement };
  }

  it("fieldEntries returns the same array for the same snapshot and a new one after the errors change", async () => {
    const { shell } = await mount();
    const s1 = shell.facade.snapshot();
    const first = shell.fieldEntries(s1);
    expect(first).toEqual([
      ["name", "Name required"],
      ["email", "Email required"],
    ]);
    expect(shell.fieldEntries(s1)).toBe(first);

    await shell.facade.setData("email", "bad");
    const s2 = shell.facade.snapshot();
    const second = shell.fieldEntries(s2);
    expect(second).not.toBe(first);
    expect(second).toEqual([
      ["name", "Name required"],
      ["email", "Email invalid"],
    ]);
    expect(shell.fieldEntries(s2)).toBe(second);
  });

  it("warningEntries returns the same array for the same snapshot and a new one after the warnings change", async () => {
    const { shell } = await mount();
    const s1 = shell.facade.snapshot();
    const first = shell.warningEntries(s1);
    expect(first).toEqual([["nickname", "Nickname recommended"]]);
    expect(shell.warningEntries(s1)).toBe(first);

    await shell.facade.setData("nickname", "long");
    const s2 = shell.facade.snapshot();
    const second = shell.warningEntries(s2);
    expect(second).not.toBe(first);
    expect(second).toEqual([["nickname", "Nickname is long"]]);
    expect(shell.warningEntries(s2)).toBe(second);
  });

  it("keeps the error row DOM nodes across a change-detection pass that changes nothing", async () => {
    const { fixture, el } = await mount();
    const rows = () => Array.from(el.querySelectorAll(".pw-shell__validation-item"));
    const before = rows();
    expect(before).toHaveLength(2);

    fixture.detectChanges();
    fixture.detectChanges();
    const after = rows();
    expect(after).toHaveLength(2);
    expect(after[0]).toBe(before[0]);
    expect(after[1]).toBe(before[1]);
  });

  it("updates the error rows when an error changes, keeping the untouched row's node", async () => {
    const { shell, settle, el } = await mount();
    const rows = () => Array.from(el.querySelectorAll(".pw-shell__validation-item"));
    const before = rows();
    expect(before.map((r) => r.textContent?.trim())).toEqual(["NameName required", "EmailEmail required"]);

    await shell.facade.setData("email", "bad");
    await settle();
    const after = rows();
    expect(after.map((r) => r.textContent?.trim())).toEqual(["NameName required", "EmailEmail invalid"]);
    // Tracked by field key: the "name" row is the same node, "email" was updated in place.
    expect(after[0]).toBe(before[0]);
    expect(after[1]).toBe(before[1]);

    await shell.facade.setData("name", "Ada");
    await settle();
    const afterRemoval = rows();
    expect(afterRemoval.map((r) => r.textContent?.trim())).toEqual(["EmailEmail invalid"]);
    expect(afterRemoval[0]).toBe(before[1]);
  });

  it("keeps the warning row DOM nodes across a change-detection pass that changes nothing", async () => {
    const { fixture, el } = await mount();
    const rows = () => Array.from(el.querySelectorAll(".pw-shell__warnings-item"));
    const before = rows();
    expect(before).toHaveLength(1);

    fixture.detectChanges();
    const after = rows();
    expect(after).toHaveLength(1);
    expect(after[0]).toBe(before[0]);
  });
});

// ---------------------------------------------------------------------------
// Busy while a navigation is in flight (workstream 1): the shell reads
// snapshot.pending, because status stays "idle" until the navigation commits.
// ---------------------------------------------------------------------------

describe("PathShell (Angular) — busy while a navigation is in flight", () => {
  it("disables Next and shows it loading until the navigation commits", async () => {
    let release!: () => void;
    const held: PathDefinition = {
      id: "held",
      steps: [
        {
          id: "a",
          title: "A",
          onLeave: () =>
            new Promise<void>((r) => {
              release = r;
            }),
        },
        { id: "b", title: "B" },
      ],
    };

    @Component({
      standalone: true,
      imports: [PathShellComponent, PathStepDirective],
      template: `
        <pw-shell [path]="path">
          <ng-template pwStep="held:a"><div class="step-a">A</div></ng-template>
          <ng-template pwStep="held:b"><div class="step-b">B</div></ng-template>
        </pw-shell>
      `,
    })
    class Host {
      path = held;
    }
    const fixture = TestBed.createComponent(Host);
    const el: HTMLElement = fixture.nativeElement;
    const settle = async () => {
      fixture.detectChanges();
      await tick();
      await tick();
      fixture.detectChanges();
    };
    await settle();
    const next = () => el.querySelector(".pw-shell__btn--next") as HTMLButtonElement;
    expect(next().disabled).toBe(false);

    next().click();
    await settle();
    expect(next().disabled).toBe(true);
    expect(next().classList.contains("pw-shell__btn--loading")).toBe(true);
    expect(el.querySelector(".step-a")).not.toBeNull();

    release();
    await settle();
    expect(el.querySelector(".step-b")).not.toBeNull();
    expect(next().disabled).toBe(false);
    expect(next().classList.contains("pw-shell__btn--loading")).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// restoreKey — a sub-path opened inside the nested shell (B-035)
// ---------------------------------------------------------------------------

describe("PathShell (Angular) — restoreKey with a sub-path", () => {
  const product: PathDefinition = { id: "product", steps: [{ id: "sku" }] };
  const details: PathDefinition = {
    id: "details",
    steps: [{ id: "form", onSubPathComplete: (_id, data) => ({ sku: data.sku }) }],
    subPaths: [product],
  };
  const outer: PathDefinition = { id: "outer", steps: [{ id: "host" }, { id: "after" }] };

  @Component({
    standalone: true,
    selector: "details-step",
    template: `Details {{ ctx.snapshot()?.data?.["name"] }} {{ ctx.snapshot()?.data?.["sku"] }}
      <button (click)="ctx.startSubPath(product, { sku: 'A1' })">AddProduct</button>`,
  })
  class DetailsStep {
    protected readonly ctx = usePathContext();
    protected readonly product = product;
  }

  @Component({
    standalone: true,
    selector: "product-step",
    template: `Product {{ ctx.snapshot()?.data?.["sku"] }}`,
  })
  class ProductStep {
    protected readonly ctx = usePathContext();
  }

  @Component({ standalone: true, selector: "after-step", template: `After {{ stored() }}` })
  class AfterStep {
    private readonly ctx = usePathContext();
    protected stored = () =>
      JSON.stringify((this.ctx.snapshot()?.data["details"] as RestoreKeyValue | undefined)?.data);
  }

  @Component({
    standalone: true,
    imports: [PathShellComponent, PathStepDirective, DetailsStep, ProductStep, AfterStep],
    template: `
      <pw-shell [path]="outer" [labels]="{ next: 'OuterNext', back: 'OuterBack' }">
        <ng-template pwStep="outer:host">
          <pw-shell
            [path]="details"
            restoreKey="details"
            [initialData]="initial"
            [labels]="{ next: 'InnerNext' }"
          >
            <ng-template pwStep="details:form"><details-step /></ng-template>
            <ng-template pwStep="product:sku"><product-step /></ng-template>
          </pw-shell>
        </ng-template>
        <ng-template pwStep="outer:after"><after-step /></ng-template>
      </pw-shell>
    `,
  })
  class Host {
    outer = outer;
    details = details;
    initial = { name: "Ted" };
  }

  it("comes back to an unfinished sub-path, and keeps one finished just before leaving", async () => {
    const fixture = TestBed.createComponent(Host);
    const settle = async () => {
      for (let i = 0; i < 4; i++) {
        fixture.detectChanges();
        await tick();
      }
      fixture.detectChanges();
    };
    await settle();
    const el: HTMLElement = fixture.nativeElement;
    const click = async (label: string) => {
      const button = Array.from(el.querySelectorAll("button")).find((b) => b.textContent?.trim() === label);
      expect(button, `button "${label}"`).toBeDefined();
      button!.click();
      await settle();
    };

    await click("AddProduct");
    expect(el.textContent).toContain("Product A1");

    // Left half-way: the outer path reads the nested form's data, without the product.
    await click("OuterNext");
    expect(el.textContent).toContain('After {"name":"Ted"}');
    await click("OuterBack");
    expect(el.textContent).toContain("Product A1");

    await click("InnerNext");
    expect(el.textContent).toContain("Details Ted A1");
    // Left at once, before anything else changes.
    await click("OuterNext");
    expect(el.textContent).toContain('After {"name":"Ted","sku":"A1"}');
    await click("OuterBack");
    expect(el.textContent).toContain("Details Ted A1");
  });
});

// The docs say that a custom header replaces the entire progress area.
describe("PathShell (Angular) — a custom header is the only progress shown", () => {
  const parent: PathDefinition = { id: "parent", steps: [{ id: "p1" }, { id: "p2" }] };
  const child: PathDefinition = { id: "child", steps: [{ id: "c1" }, { id: "c2" }] };
  async function inSubPath() {
    const engine = new PathEngine();
    await engine.start(parent, {});
    await engine.startSubPath(child, {});
    return engine;
  }
  async function finished() {
    const engine = new PathEngine();
    await engine.start(parent, {});
    await engine.next();
    await engine.next();
    return engine;
  }

  async function mountWith(engine: PathEngine): Promise<HTMLElement> {
    @Component({
      standalone: true,
      imports: [PathShellComponent, PathShellHeaderDirective],
      template: `
        <pw-shell [path]="path" [engine]="engine">
          <ng-template pwShellHeader><div class="custom-header"></div></ng-template>
        </pw-shell>
      `,
    })
    class Host {
      path = parent;
      engine = engine;
    }
    const fixture = TestBed.createComponent(Host);
    fixture.detectChanges();
    await tick();
    fixture.detectChanges();
    return fixture.nativeElement;
  }

  it("while a sub-path is open", async () => {
    const root = await mountWith(await inSubPath());
    expect(root.querySelectorAll(".custom-header")).toHaveLength(1);
    expect(root.querySelector(".pw-shell__root-progress, .pw-shell__header")).toBeNull();
  });

  it("when the path has finished", async () => {
    const root = await mountWith(await finished());
    expect(root.querySelectorAll(".custom-header")).toHaveLength(1);
    expect(root.querySelector(".pw-shell__root-progress, .pw-shell__header")).toBeNull();
  });
});
