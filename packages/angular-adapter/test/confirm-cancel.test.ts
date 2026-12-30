// @vitest-environment jsdom
import "zone.js";
import "zone.js/testing";
import "@angular/compiler";
import { beforeAll } from "vitest";
import { ChangeDetectorRef, Component, TemplateRef } from "@angular/core";
import type { ComponentFixture } from "@angular/core/testing";
import { TestBed } from "@angular/core/testing";
import {
  BrowserDynamicTestingModule,
  platformBrowserDynamicTesting,
} from "@angular/platform-browser-dynamic/testing";
import type { PathDefinition, PathEngine } from "@daltonr/pathwrite-core";
import { CONFIRM_STEP_KEYS, describeConfirmCancel } from "#test-utils/confirm-cancel-shell";
import type { ConfirmShellDriver, ConfirmShellProps } from "#test-utils/confirm-cancel-shell";
import { describeShellAccessibility } from "#test-utils/shell-accessibility";
import { describeShellFocus } from "#test-utils/shell-focus";
import { describeShellLabels } from "#test-utils/shell-labels";
import { STEP_ATTR } from "#test-utils/shell-safety";
import { usePathContext } from "../src/index";
import { PathShellComponent, PathShellFooterDirective, PathStepDirective } from "../src/shell";

beforeAll(() => {
  // As in path-shell.test.ts: esbuild emits no decorator metadata, so give
  // JIT the constructor parameters AOT would have recorded.
  for (const directive of [PathStepDirective, PathShellFooterDirective])
    (directive as unknown as { ctorParameters: () => unknown[] }).ctorParameters = () => [
      { type: TemplateRef },
    ];
  TestBed.initTestEnvironment(BrowserDynamicTestingModule, platformBrowserDynamicTesting(), {
    teardown: { destroyAfterEach: true },
  });
});

@Component({
  selector: "cancel-step",
  standalone: true,
  template: `<button type="button" (click)="context.cancel()">STEP CANCEL</button
    ><button type="button" class="pw-shell__btn--cancel">DECOY</button>`,
})
class CancelStep {
  context = usePathContext();
}

const stepTemplates = CONFIRM_STEP_KEYS.map(
  (k) => `<ng-template pwStep="${k}"><div ${STEP_ATTR}="${k}"><cancel-step /></div></ng-template>`
).join("\n");
const inputs = `[path]="path" [engine]="engine" [autoStart]="false" [confirm]="props.confirm"
  [labels]="props.labels"`;

@Component({
  standalone: true,
  imports: [PathShellComponent, PathStepDirective, CancelStep],
  template: `<pw-shell ${inputs}>${stepTemplates}</pw-shell>`,
})
class Host {
  path!: PathDefinition;
  engine!: PathEngine;
  props: ConfirmShellProps = {};
}

@Component({
  standalone: true,
  imports: [PathShellComponent, PathStepDirective, PathShellFooterDirective, CancelStep],
  template: `<pw-shell ${inputs}
    >${stepTemplates}
    <ng-template pwShellFooter let-actions="actions">
      <button type="button" (click)="actions.cancel()">FOOTER CANCEL</button>
    </ng-template>
  </pw-shell>`,
})
class FooterHost extends Host {}

const settle = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

function driver(): ConfirmShellDriver {
  let fixture: ComponentFixture<Host> | null = null;
  const flush = async () => {
    fixture!.detectChanges();
    await settle();
    fixture!.detectChanges();
  };
  return {
    async mount(engine, path, props) {
      fixture = TestBed.createComponent(props.customFooter ? FooterHost : Host);
      Object.assign(fixture.componentInstance, { engine, path, props });
      await flush();
    },
    root: () => fixture!.nativeElement as HTMLElement,
    flush,
    async swapEngine(engine) {
      fixture!.componentInstance.engine = engine;
      // Without Zone.js, the default since Angular 21, a changed field has to be announced.
      fixture!.componentRef.injector.get(ChangeDetectorRef).markForCheck();
      await flush();
    },
    unmount: () => fixture?.destroy(),
  };
}

describeConfirmCancel("Angular", driver);
describeShellAccessibility("Angular", driver);
describeShellLabels("Angular", driver);
describeShellFocus("Angular", driver);
