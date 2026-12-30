// @vitest-environment jsdom
import "zone.js";
import "zone.js/testing";
import "@angular/compiler";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { ChangeDetectorRef, Component, TemplateRef } from "@angular/core";
import type { ComponentFixture } from "@angular/core/testing";
import { TestBed } from "@angular/core/testing";
import {
  BrowserDynamicTestingModule,
  platformBrowserDynamicTesting,
} from "@angular/platform-browser-dynamic/testing";
import type { PathDefinition, PathEngine } from "@daltonr/pathwrite-core";
import { captureExpectedConsole } from "#test-utils/console";
import {
  ALL_STEP_KEYS,
  assertShellSafety,
  newShellReached,
  shellTimeout,
  SHELL_LABELS,
  STEP_ATTR,
} from "#test-utils/shell-safety";
import type { ShellDriver } from "#test-utils/shell-safety";
import { PathShellComponent, PathStepDirective } from "../src/shell";

/**
 * P2 for the Angular PathShell (docs/proposals/adapter-parity.md). The step
 * templates are written statically, so the host declares one for every key a
 * generated scenario can need (ALL_STEP_KEYS).
 */

beforeAll(() => {
  // As in path-shell.test.ts: esbuild emits no decorator metadata, so give
  // JIT the constructor parameters AOT would have recorded.
  (PathStepDirective as unknown as { ctorParameters: () => unknown[] }).ctorParameters = () => [
    { type: TemplateRef },
  ];
  TestBed.initTestEnvironment(BrowserDynamicTestingModule, platformBrowserDynamicTesting(), {
    teardown: { destroyAfterEach: true },
  });
});

const stepTemplates = ALL_STEP_KEYS.map(
  (k) => `<ng-template pwStep="${k}"><div ${STEP_ATTR}="${k}">${k}</div></ng-template>`
).join("\n");

@Component({
  standalone: true,
  imports: [PathShellComponent, PathStepDirective],
  template: `
    <pw-shell [path]="path" [engine]="engine" [autoStart]="false" [labels]="labels">
      ${stepTemplates}
    </pw-shell>
  `,
})
class Host {
  labels = SHELL_LABELS;
  path!: PathDefinition;
  engine!: PathEngine;
}

const settle = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

function angularShellDriver(): ShellDriver {
  let fixture: ComponentFixture<Host> | null = null;
  const render = async () => {
    fixture!.detectChanges();
    await settle();
    fixture!.detectChanges();
  };
  return {
    async mount(engine, path) {
      fixture = TestBed.createComponent(Host);
      fixture.componentInstance.path = path;
      fixture.componentInstance.engine = engine;
      await render();
    },
    root: () => fixture!.nativeElement as HTMLElement,
    flush: render,
    async swapEngine(engine) {
      fixture!.componentInstance.engine = engine;
      // Without Zone.js, the default since Angular 21, a changed field has to be announced.
      fixture!.componentRef.injector.get(ChangeDetectorRef).markForCheck();
      await render();
    },
    async run(action) {
      await action();
    },
    unmount: () => fixture?.destroy(),
  };
}

describe("PathShell (Angular) shell safety (P2)", () => {
  const reached = newShellReached();

  beforeEach(() => {
    captureExpectedConsole(["has an async shouldSkip", "Async guard detected on step"], ["warn", "error"]);
  });

  it(
    "renders the right content and controls for every generated state",
    async () => {
      await assertShellSafety(angularShellDriver, reached);
    },
    shellTimeout()
  );

  afterAll(() => {
    // Precondition, asserted rather than assumed (D5).
    for (const [name, count] of Object.entries(reached)) {
      expect(count, `reached.${name}`).toBeGreaterThan(0);
    }
  });
});
