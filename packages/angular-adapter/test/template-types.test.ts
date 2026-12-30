import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { createCompilerHost, performCompilation, type CompilerOptions } from "@angular/compiler-cli";
import ts from "typescript";
import { describe, expect, it } from "vitest";

// What Angular's compiler makes of an app's custom shell templates under
// `strictTemplates`. Here it reads the adapter's source; in
// `npm run verify:angular`, which has none, it reads the installed package.

const here = dirname(fileURLToPath(import.meta.url));
const fromSource = existsSync(join(here, "../src/shell.ts"));

/** Compiles an app with this inside its `<pw-shell>`, and returns the errors. */
function errorsIn(slot: string): string[] {
  const file = join(here, "app-under-test.ts");
  const source = `
    import { Component, Input } from "@angular/core";
    import {
      PathShellComponent, PathShellCompletionDirective, PathShellFooterDirective, PathShellHeaderDirective,
    } from "@daltonr/pathwrite-angular/shell";

    @Component({ selector: "app-name", standalone: true, template: "{{ name }}" })
    export class NameComponent { @Input() name = ""; }

    @Component({
      standalone: true,
      imports: [
        NameComponent, PathShellComponent, PathShellCompletionDirective, PathShellFooterDirective, PathShellHeaderDirective,
      ],
      template: \`<pw-shell [path]="path">${slot}</pw-shell>\`,
    })
    export class App { path = { id: "p", steps: [{ id: "a" }] }; }
  `;
  const options: CompilerOptions = {
    strict: true,
    strictTemplates: true,
    // On in new Angular projects. The adapter's own source is not written for it.
    noPropertyAccessFromIndexSignature: !fromSource,
    noEmit: true,
    skipLibCheck: true,
    experimentalDecorators: true,
    useDefineForClassFields: false,
    target: ts.ScriptTarget.ES2022,
    module: ts.ModuleKind.ES2022,
    moduleResolution: ts.ModuleResolutionKind.Bundler,
    types: [],
    paths: fromSource
      ? {
          "@daltonr/pathwrite-angular/shell": [join(here, "../src/shell.ts")],
          "@daltonr/pathwrite-angular": [join(here, "../src/index.ts")],
          "@daltonr/pathwrite-core": [join(here, "../../core/src/index.ts")],
        }
      : {},
  };
  const host = createCompilerHost({ options });
  const { fileExists, readFile, getSourceFile } = host;
  host.fileExists = (name) => name === file || fileExists.call(host, name);
  host.readFile = (name) => (name === file ? source : readFile.call(host, name));
  host.getSourceFile = (name, ...rest) =>
    name === file
      ? ts.createSourceFile(name, source, rest[0], true)
      : getSourceFile.call(host, name, ...rest);
  const { diagnostics } = performCompilation({ rootNames: [file], options, host });
  return diagnostics
    .filter(({ category }) => category === ts.DiagnosticCategory.Error)
    .map(({ messageText }) =>
      ts.flattenDiagnosticMessageText(messageText, " ").replace(/ Did you mean .*/, "")
    );
}

describe("types of the shell's custom templates", () => {
  it("accepts what the snapshot and the actions have, and any use of the data", () => {
    expect(
      errorsIn(`
        <ng-template pwShellHeader let-s>{{ s.stepIndex + 1 }} of {{ s.stepCount }}</ng-template>
        <ng-template pwShellFooter let-s let-actions="actions">
          <button (click)="actions.previous()" [disabled]="s.isFirstStep || s.pending !== null">Back</button>
          <button (click)="actions.goToStep('a', { validateOnLeave: true })">First</button>
        </ng-template>
        <ng-template pwShellCompletion let-s>
          <app-name [name]="s.data.name" /> {{ s.data.products.length }}
        </ng-template>
      `)
    ).toEqual([]);
  }, 60_000);

  it("refuses names they do not have", () => {
    const errors = errorsIn(`
      <ng-template pwShellHeader let-s>{{ s.stepIndx }}</ng-template>
      <ng-template pwShellFooter let-s let-actions="actions">
        <button (click)="actions.back()" [disabled]="s.isFirst">Back</button>
      </ng-template>
      <ng-template pwShellCompletion let-s>{{ s.dta }}</ng-template>
    `);
    // Whole messages, so that any other error shows up here as itself.
    expect(errors.sort()).toEqual([
      "Property 'back' does not exist on type 'PathShellActions'.",
      "Property 'dta' does not exist on type 'PathSnapshot<any>'.",
      "Property 'isFirst' does not exist on type 'PathSnapshot<any>'.",
      "Property 'stepIndx' does not exist on type 'PathSnapshot<any>'.",
    ]);
  }, 60_000);
});
