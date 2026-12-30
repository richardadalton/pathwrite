#!/usr/bin/env node
/**
 * Compiles the TypeScript examples in the documentation against the packages'
 * real types, with `strict` on.
 *
 * Covers every `ts`, `tsx`, `typescript`, `vue` and `svelte` block in README.md,
 * docs/ and the package READMEs. Angular, Vue and Svelte templates are checked
 * by each framework's own compiler. What a template refers to that is the
 * reader's own, `any` in the context file, is not checked beyond its name.
 * (docs/proposals/ is history, and the code book has its own check.) The types
 * come from each package's dist/, so build first.
 *
 * Most examples are fragments, so each is completed before it is compiled:
 *
 *   - A lone step, hook, class member or piece of JSX is wrapped in what it
 *     belongs to. `...` stands for code left out.
 *   - A name the example does not declare is looked for in the framework's
 *     package, in Pathwrite's, then in the other examples on the page. If it is
 *     the reader's own, such as `api`, it must be in docs-examples-context.ts.
 *     An example with Pathwrite imports of its own has to have all it needs.
 *   - An example that starts with a file name, `// application-path.ts`, can be
 *     imported by the others on its page.
 *
 * And some say more than "this compiles":
 *
 *   - A line whose comment says "TS error" must not compile.
 *   - A documented method signature, or a declaration of something Pathwrite
 *     exports, must match the real one.
 *
 * To leave an example out, put `<!-- not checked: <reason> -->` above it.
 */
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const CONTEXT = join(root, "scripts/docs-examples-context.ts");
const IGNORED_DIRS = ["proposals", "annotated_code"];

const PACKAGES = ["core", "store", "react", "react-native", "vue", "svelte", "solid", "angular"];
const packageDir = (name) =>
  join(root, "packages", ["core", "store"].includes(name) ? name : `${name}-adapter`);

/** Where an undeclared name may come from, by framework, in order. */
const SOURCES = {
  core: [],
  store: ["@daltonr/pathwrite-store"],
  react: ["@daltonr/pathwrite-react", "react"],
  "react-native": ["@daltonr/pathwrite-react-native", "react", "react-native"],
  vue: ["@daltonr/pathwrite-vue", "vue"],
  svelte: ["@daltonr/pathwrite-svelte"],
  solid: ["@daltonr/pathwrite-solid", "solid-js"],
  angular: [
    "@daltonr/pathwrite-angular",
    "@daltonr/pathwrite-angular/shell",
    "@angular/core",
    "@angular/forms",
  ],
};
const SHARED = ["@daltonr/pathwrite-core", "@daltonr/pathwrite-store", "vitest"];

const options = {
  strict: true,
  noEmit: true,
  target: ts.ScriptTarget.ES2022,
  module: ts.ModuleKind.ES2022,
  moduleResolution: ts.ModuleResolutionKind.Bundler,
  jsx: ts.JsxEmit.ReactJSX,
  skipLibCheck: true,
  experimentalDecorators: true,
  useDefineForClassFields: false,
  types: ["node"],
  lib: ["lib.es2022.d.ts", "lib.dom.d.ts", "lib.dom.iterable.d.ts"],
};

// ---------------------------------------------------------------------------
// Reading the examples
// ---------------------------------------------------------------------------

const markdownIn = (dir) =>
  readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return IGNORED_DIRS.includes(name) ? [] : markdownIn(path);
    return name.endsWith(".md") ? [path] : [];
  });

function frameworkOf(page, source) {
  const said = /^\/\/ (React Native|React|Vue|Svelte|Solid|Angular)\b/.exec(source)?.[1];
  if (said) return said.toLowerCase().replace(" ", "-");
  const name = /(?:packages\/|frameworks\/)([a-z-]+)/.exec(page)?.[1]?.replace(/-adapter$/, "");
  if (name === "solidjs") return "solid";
  if (name in SOURCES) return name;
  return page.includes("reference/") ? "core" : "react";
}

function examplesIn(file) {
  const page = relative(root, file);
  const markdown = readFileSync(file, "utf8");
  const found = [];
  for (const match of markdown.matchAll(/^( *)```(ts|tsx|typescript|vue|svelte)\b.*\n([\s\S]*?)^ *```/gm)) {
    const [, , language, body] = match;
    const above = markdown.slice(0, match.index);
    let line = above.split("\n").length + 1;
    let source = body;
    let name = /^\/\/ ([\w./-]+?)(?:\.tsx?)\s*(?:[—(].*)?$/m.exec(body.split("\n", 1)[0])?.[1];
    const component = language === "vue" || language === "svelte" ? body : undefined;
    const componentLine = line;
    if (component) {
      const script = /^([\s\S]*?<script\b[^>]*>)([\s\S]*?)<\/script>/.exec(body);
      if (script) line += script[1].split("\n").length - 1;
      source = script?.[2] ?? "";
      name = undefined;
    }
    found.push({
      page,
      line,
      source,
      language,
      component,
      componentLine,
      name: name?.split("/").pop(),
      framework: frameworkOf(page, source),
      unchecked: /<!-- not checked: .+ -->\s*$/.test(above),
    });
  }
  return found;
}

// ---------------------------------------------------------------------------
// Completing a fragment
// ---------------------------------------------------------------------------

const parse = (code) =>
  ts.createSourceFile("example.tsx", code, ts.ScriptTarget.ES2022, true, ts.ScriptKind.TSX);
const parses = (code) => parse(code).parseDiagnostics.length === 0;

/** `...` stands for code left out. Keeps the line count. */
const fillElisions = (code) =>
  code
    .replace(/=\{\s*(?:\{\s*(?:\.\.\.|…)\s*\}|\.\.\.|…)\s*\}/g, "={undefined as any}")
    .replace(/^(\s*)(?:\.\.\.|…)\s*$/gm, "$1;")
    .replace(/\{\s*(?:\.\.\.|…)\s*\}/g, "{}");

const CORE = `import("@daltonr/pathwrite-core")`;
const SHAPES = {
  PathStep:
    "id title meta shouldSkip canMoveNext canMovePrevious fieldErrors fieldWarnings onEnter onLeave onSubPathComplete onSubPathCancel",
  StepChoice: "id title meta select steps shouldSkip",
  PathDefinition: "id title steps subPaths onComplete onCancel confirmCancel completionBehaviour",
};

/** The Pathwrite type that has all of an object literal's keys. */
function shapeOf(objectLiteral) {
  const value = parse(`(${objectLiteral}\n)`).statements[0]?.expression?.expression;
  if (!value || !ts.isObjectLiteralExpression(value)) return undefined;
  const keys = value.properties.map((property) => property.name?.getText());
  return Object.keys(SHAPES).find((shape) => keys.every((key) => SHAPES[shape].split(" ").includes(key)));
}

/** Returns the code to put before and after a fragment to make a module of it. */
function wrapperFor(code) {
  const file = parse(code);
  const [first] = file.statements;
  const looksLikeObject = first && (ts.isBlock(first) || ts.isLabeledStatement(first));
  if (!file.parseDiagnostics.length && !looksLikeObject) {
    return file.statements.some(ts.isReturnStatement) ? ["async function _example() {", "}"] : ["", ""];
  }
  const typed = (shape, partial) =>
    shape
      ? `const _example: ${partial ? "Partial<" : ""}${CORE}.${shape}<any>${partial ? ">" : ""} = `
      : "const _example = ";
  if (first && ts.isBlock(first) && parses(`(${code}\n)`)) return [`${typed(shapeOf(code), false)}(`, ");"];
  if (parses(`({${code}\n})`)) return [`${typed(shapeOf(`{${code}\n}`), true)}{`, "};"];
  if (parses(`class Example {${code}\n}`)) return ["class _Example {", "}"];
  if (parses(`<>${code}</>`)) return ["const _example = <>", "</>;"];
  return ["", ""];
}

/** Statements followed by several JSX elements: gives the elements one parent. */
function joinJsx(code) {
  const at = code.search(/^<(?!\/)/m);
  if (at < 0 || parses(code)) return code;
  const joined = `${code.slice(0, at)}<>${code.slice(at).trimEnd()}</>;\n`;
  return parses(joined) ? joined : code;
}

/** `engine.next(): Promise<void>` or `snapshot.pending: { … } | null`, to compare with the real thing. */
function documentedMember(code) {
  const text = code.trim().replace(/;$/, "");
  const method = /^(?:(engine|PathEngine)\.)?(\w+)(<[^(]*>)?(\([\s\S]*\)):\s*([\s\S]+)$/.exec(text);
  const property = /^((?:snapshot|engine)\.\w+):\s*([\s\S]+)$/.exec(text);
  const compare = (type, real) =>
    `export function _example<TData extends PathData>(engine: PathEngine<TData>, snapshot: PathSnapshot<TData>) {` +
    ` type Documented = ${type}\n; const real: Documented = ${real}; const same: typeof ${real} = null! as Documented;`;
  if (method) {
    const [, owner = "engine", name, generics = "", parameters, result] = method;
    const real = `${owner}.${name}`;
    return (
      compare(`${generics}${parameters} => ${result}`, real) +
      ` const count: Parameters<typeof ${real}>["length"] = null! as Parameters<Documented>["length"];` +
      ` const back: Parameters<Documented>["length"] = null! as Parameters<typeof ${real}>["length"]; }`
    );
  }
  return property && `${compare(property[2], property[1])} }`;
}

/** Compares a declaration in an example with Pathwrite's own export of that name. */
function compareWithReal(node) {
  const name = node.name.text;
  const real = `${CORE}.${name}`;
  if (ts.isFunctionDeclaration(node)) {
    return `{ const documented: typeof ${real} = ${name}; const real: typeof ${name} = null! as typeof ${real}; }`;
  }
  const args = node.typeParameters ? `<${node.typeParameters.map(() => `${CORE}.PathData`).join(", ")}>` : "";
  const keys = ts.isInterfaceDeclaration(node) || ts.isClassDeclaration(node);
  return (
    `{ const documented: ${real}${args} = null! as ${name}${args}; const real: ${name}${args} = null! as ${real}${args};` +
    (keys
      ? ` const extra: keyof ${real}${args} = null! as keyof ${name}${args};` +
        ` const missing: keyof ${name}${args} = null! as keyof ${real}${args};`
      : "") +
    " }"
  );
}

// ---------------------------------------------------------------------------
// Compiling
// ---------------------------------------------------------------------------

function namesIn(code) {
  const names = new Set();
  const own = [];
  const add = (binding) => {
    if (ts.isIdentifier(binding)) names.add(binding.text);
    else binding.elements.forEach((element) => element.name && add(element.name));
  };
  for (const node of parse(code).statements) {
    if (ts.isVariableStatement(node)) node.declarationList.declarations.forEach(({ name }) => add(name));
    else if (ts.isImportDeclaration(node)) {
      const { name, namedBindings } = node.importClause ?? {};
      if (name) add(name);
      if (namedBindings && ts.isNamedImports(namedBindings))
        namedBindings.elements.forEach((e) => add(e.name));
    } else if (node.name && ts.isIdentifier(node.name)) {
      add(node.name);
      own.push(node);
    }
  }
  names.delete("_example");
  names.delete("_Example");
  return { names, own };
}

const missing = PACKAGES.filter((name) => !existsSync(join(packageDir(name), "dist")));
if (missing.length) {
  console.error(`Not built: ${missing.join(", ")}. Run npm run build first.`);
  process.exit(1);
}

const pages = [
  join(root, "README.md"),
  ...markdownIn(join(root, "docs")),
  ...PACKAGES.map((name) => join(packageDir(name), "README.md")),
];
const all = pages.flatMap(examplesIn);
const examples = all.filter((example) => !example.unchecked);

/** The examples that show parts of one file, as `// services.ts` and `// services.ts (continued)`. */
const partsOf = (page, name) => examples.filter((example) => example.page === page && example.name === name);

const baseHost = ts.createCompilerHost(options);
const parsed = new Map();
const readSource = (file, language) => {
  if (!parsed.has(file)) parsed.set(file, baseHost.getSourceFile(file, language));
  return parsed.get(file);
};
const resolveReal = (name, from = CONTEXT) =>
  ts.resolveModuleName(name, from, options, baseHost).resolvedModule;

/** The names each module exports, for finding where an undeclared one comes from. */
const exportsOf = (() => {
  const modules = [...new Set([...Object.values(SOURCES).flat(), ...SHARED])];
  const files = modules.map((name) => [name, resolveReal(name)?.resolvedFileName]);
  const program = ts.createProgram([...files.map(([, file]) => file), CONTEXT], options, {
    ...baseHost,
    getSourceFile: readSource,
  });
  const checker = program.getTypeChecker();
  const list = (file) => {
    const symbol = checker.getSymbolAtLocation(program.getSourceFile(file));
    return new Set(checker.getExportsOfModule(symbol).map((entry) => entry.name));
  };
  return new Map([...files, ["context", CONTEXT]].map(([name, file]) => [name, list(file)]));
})();

for (const example of examples) {
  const member = documentedMember(example.source);
  const code = joinJsx(fillElisions(example.source));
  const [before, after] = member ? ["", ""] : wrapperFor(code);
  example.code = member ?? code;
  example.before = before;
  example.after = after;
  example.directory = join(root, "docs/.examples", example.page.replace(/\W+/g, "-"));
  example.file = join(example.directory, `line-${example.line}.tsx`);
  example.imports = new Map();
  Object.assign(example, namesIn(`${before}\n${example.code}\n${after}`));
  // Signatures are documented without a body, and some examples show the same thing several ways.
  example.ignore = new Set([2391, 2393, 2451, 2564]);
  example.comparisons = example.own
    .filter((node) => exportsOf.get("@daltonr/pathwrite-core").has(node.name.text))
    .filter((node) => !/\{\s*(?:\.\.\.|…)\s*\}/.test(example.source))
    .map(compareWithReal);
}

/** Line 1 holds what was added, so an example's own first line is always line 2. */
function textOf({ framework, imports, before, code, after, names, comparisons }) {
  const added = [...imports].map(([name, from]) => `import { ${name} } from "${from}";`);
  const exported = [...names].filter((name) => {
    const already = new RegExp(
      `export (?:default |declare |async )*(?:const|let|function|class|interface|type) ${name}\\b`
    );
    return !imports.has(name) && !already.test(code);
  });
  const jsx = framework === "solid" ? "/** @jsxImportSource solid-js */ " : "";
  return `${jsx}${added.join(" ")}${before}\n${code}\n${after}\nexport { ${exported.join(", ")} };\n${comparisons.join("\n")}`;
}

/** Files made up for the examples: the reader's own, where whatever is imported exists as `any`, and joined parts. */
const madeUp = new Map();
function readersFile(specifier) {
  const file = join(root, "docs/.examples/reader", `${specifier.replace(/\W+/g, "-")}.ts`);
  if (!madeUp.has(file)) {
    const names = new Set();
    for (const { code } of examples) {
      for (const node of parse(code).statements) {
        const from = node.moduleSpecifier?.text;
        if (from !== specifier) continue;
        const bindings = node.importClause?.namedBindings ?? node.exportClause;
        if (node.importClause?.name) names.add("default");
        if (bindings && ts.isNamespaceImport(bindings)) {
          for (const [, used] of code.matchAll(new RegExp(`\\b${bindings.name.text}\\.(\\w+)`, "g")))
            names.add(used);
        }
        bindings?.elements?.forEach((element) => names.add((element.propertyName ?? element.name).text));
      }
    }
    const lines = [...names].map((name) => {
      if (name === "default") return "declare const _default: any; export default _default;";
      // Angular only accepts real components in `imports`.
      if (/\wComponent$/.test(name))
        return `import { Component } from "@angular/core"; @Component({ standalone: true, template: "" }) export class ${name} {}`;
      return `export declare const ${name}: any; export type ${name} = any;`;
    });
    madeUp.set(file, `${lines.join("\n")}\nexport {};`);
  }
  return file;
}

function compile() {
  const files = new Map(examples.map((example) => [example.file, textOf(example)]));
  const isReaders = (specifier) => /^(\.|@myorg\/|@react-native-async-storage\/|express$)/.test(specifier);
  const host = {
    ...baseHost,
    fileExists: (file) => files.has(file) || madeUp.has(file) || baseHost.fileExists(file),
    readFile: (file) => files.get(file) ?? madeUp.get(file) ?? baseHost.readFile(file),
    getSourceFile: (file, language) => {
      const text = files.get(file) ?? madeUp.get(file);
      return text === undefined
        ? readSource(file, language)
        : ts.createSourceFile(file, text, language, true);
    },
    resolveModuleNames: (specifiers, from) => {
      const page = examples.find((example) => example.file === from);
      return specifiers.map((specifier) => {
        const part = examples.find((example) => example.file === join(dirname(from), `${specifier}.tsx`));
        if (!page && part) return { resolvedFileName: part.file, extension: ".tsx" };
        if (!page) return resolveReal(specifier, from);
        if (specifier === "context") return { resolvedFileName: CONTEXT, extension: ".ts" };
        const line = /^\.\/line-(\d+)$/.exec(specifier)?.[1];
        const name = specifier
          .split("/")
          .pop()
          .replace(/\.[jt]sx?$/, "");
        const onPage = line
          ? examples.filter((example) => example.page === page.page && example.line === Number(line))
          : specifier.startsWith(".")
            ? partsOf(page.page, name)
            : [];
        if (onPage.length === 1) return { resolvedFileName: onPage[0].file, extension: ".tsx" };
        if (onPage.length > 1) {
          const file = join(page.directory, `${name}.ts`);
          madeUp.set(file, onPage.map((part) => `export * from "./line-${part.line}";`).join("\n"));
          return { resolvedFileName: file, extension: ".ts" };
        }
        const real = isReaders(specifier) ? undefined : resolveReal(specifier, from);
        if (real || !isReaders(specifier) || /\.css$/.test(specifier)) return real;
        return { resolvedFileName: readersFile(specifier), extension: ".ts" };
      });
    },
  };
  const program = ts.createProgram([...files.keys()], options, host);
  for (const example of examples) {
    const file = program.getSourceFile(example.file);
    const found = [...program.getSyntacticDiagnostics(file), ...program.getSemanticDiagnostics(file)];
    example.diagnostics = found.filter(({ code }) => !example.ignore.has(code));
  }
}

const UNDECLARED = new Set([2304, 2503, 2552, 2582, 2593, 2663, 2693, 18004]);
const undeclaredName = ({ code, messageText }) =>
  UNDECLARED.has(code)
    ? /'([\w$]+)'/.exec(ts.flattenDiagnosticMessageText(messageText, " "))?.[1]
    : undefined;

function sourceOf(name, example) {
  const module = [...SOURCES[example.framework], ...SHARED].find((entry) => exportsOf.get(entry).has(name));
  if (module) return module;
  const others = examples.filter(
    (other) =>
      other !== example &&
      !other.component &&
      other.page === example.page &&
      other.framework === example.framework &&
      other.names.has(name) &&
      !other.imports.has(name)
  );
  const nearest = others.filter((other) => other.line < example.line).pop() ?? others[0];
  if (nearest) return `./line-${nearest.line}`;
  return exportsOf.get("context").has(name) ? "context" : undefined;
}

// Importing a name can reveal another that was hidden by its error, so repeat until nothing is found.
for (let found = true; found;) {
  compile();
  found = false;
  for (const example of examples) {
    for (const diagnostic of example.diagnostics) {
      const name = undeclaredName(diagnostic);
      if (!name || example.imports.has(name) || example.names.has(name)) continue;
      const from = sourceOf(name, example);
      if (!from) continue;
      example.imports.set(name, from);
      found = true;
    }
  }
}

// ---------------------------------------------------------------------------
// Reporting
// ---------------------------------------------------------------------------

const saysError = (text) => /\/\/.*\bTS error\b/.test(text);

const problems = [];
for (const example of examples) {
  if (/^\s*import .*from "@daltonr\//m.test(example.source)) {
    const forgotten = [...example.imports].filter(([, from]) => from.startsWith("@daltonr/"));
    for (const [name, from] of forgotten)
      problems.push({
        page: example.page,
        line: example.line,
        message: `Does not import '${name}' from ${from}.`,
      });
  }
  const lines = example.source.split("\n");
  const wanted = new Set(lines.flatMap((text, i) => (saysError(text) ? [i] : [])));
  const seen = new Set();
  for (const diagnostic of example.diagnostics) {
    const position = ts.getLineAndCharacterOfPosition(diagnostic.file, diagnostic.start ?? 0);
    const line = position.line - 1;
    if (wanted.has(line)) {
      seen.add(line);
      continue;
    }
    const inExample = line >= 0 && line < lines.length - 1;
    const name = undeclaredName(diagnostic);
    const message = ts.flattenDiagnosticMessageText(diagnostic.messageText, "\n    ");
    const hint = inExample ? "" : "Differs from the real declaration: ";
    problems.push({
      page: example.page,
      line: example.line + (inExample ? line : 0),
      message:
        name && !example.imports.has(name)
          ? `'${name}' is not declared, imported or exported by a package. If it is the reader's own, add it to scripts/docs-examples-context.ts.`
          : `${hint}TS${diagnostic.code}: ${message}`,
    });
  }
  for (const line of wanted) {
    if (!seen.has(line))
      problems.push({
        page: example.page,
        line: example.line + line,
        message: "Says it is a TS error, but it compiles.",
      });
  }
}

// ---------------------------------------------------------------------------
// Templates: whole components, checked by each framework's own compiler
// ---------------------------------------------------------------------------

const scratch = join(root, ".docs-examples");

function write(file, text) {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, text);
}

/** Writes the examples of one framework to disk, and returns the file each one is in. */
function writeProject(directory, chosen) {
  const placed = new Map();
  for (const page of new Set(chosen.map((example) => example.page))) {
    const folder = join(directory, page.replace(/\W+/g, "-"));
    const onPage = examples.filter((example) => example.page === page);
    const wanted = new Set();
    for (const example of onPage) {
      const { component, language, line, imports } = example;
      if (!component) {
        const file = join(folder, `line-${line}.tsx`);
        // Those here only to be imported have been checked already.
        write(file, chosen.includes(example) ? textOf(example) : `// @ts-nocheck\n${textOf(example)}`);
        if (chosen.includes(example)) placed.set(file, example);
        continue;
      }
      const hasScript = component.includes("<script");
      if (!/from "@daltonr\//.test(component)) {
        for (const [name] of component.matchAll(/\b[A-Za-z_]\w*\b/g)) {
          const from = sourceOf(name, example);
          if (from && !example.names.has(name)) imports.set(name, from);
        }
      }
      const added = [...imports].map(([name, from]) => `import { ${name} } from "${from}";`).join(" ");
      const tag = language === "vue" ? '<script setup lang="ts">' : '<script lang="ts">';
      const text = hasScript
        ? component.replace(/<script\b[^>]*>/, (open) => open + added)
        : component.replace(/\n$/, "") + `${tag}${added}</script>\n`;
      const file = join(folder, `line-${line}.${language}`);
      write(file, text);
      placed.set(file, example);
    }
    for (const { code } of onPage) {
      for (const [, specifier] of code.matchAll(/from "(\.[^"]+)"/g)) wanted.add(specifier);
    }
    for (const specifier of wanted) {
      const parts = partsOf(
        page,
        specifier
          .split("/")
          .pop()
          .replace(/\.[jt]sx?$/, "")
      );
      const file = `${join(folder, specifier)}.ts`;
      if (/^\.\/line-/.test(specifier)) continue;
      if (parts.length) write(file, parts.map(({ line }) => `export * from "./line-${line}";`).join("\n"));
      else write(file, `${madeUp.get(readersFile(specifier))}`);
    }
  }
  const compilerOptions = {
    ...options,
    target: "ES2022",
    module: "ES2022",
    moduleResolution: "bundler",
    jsx: "react-jsx",
    lib: ["ES2022", "DOM", "DOM.Iterable"],
    allowJs: true,
    checkJs: true,
    paths: { context: [CONTEXT] },
  };
  write(
    join(directory, "tsconfig.json"),
    JSON.stringify({
      compilerOptions,
      vueCompilerOptions: { strictTemplates: true },
      angularCompilerOptions: { strictTemplates: true },
      files: [...placed.keys()],
      include: [],
    })
  );
  return placed;
}

async function run(command, ...args) {
  const child = spawn(join(root, "node_modules/.bin", command), args, { cwd: scratch });
  let text = "";
  child.stdout.on("data", (data) => (text += data));
  child.stderr.on("data", (data) => (text += data));
  const status = await new Promise((done, fail) => child.on("close", done).on("error", fail));
  // ngc colours its output whatever it is told.
  return { status, text: text.replace(/\u001b\[\d+m/g, "") };
}

const ERROR_LINES = [
  /^(?<file>[^\s(]+)\((?<line>\d+),\d+\): error (?<message>.*)$/, // vue-tsc
  /^(?<file>\S+?):(?<line>\d+):\d+ - error (?<message>.*)$/, // ngc
  /^\d+ ERROR "(?<file>[^"]+)" (?<line>\d+):\d+ "(?<message>.*)"$/, // svelte-check
];

async function checkTemplates(language, isChosen, compile) {
  const directory = join(scratch, language);
  const placed = writeProject(directory, examples.filter(isChosen));
  const { status, text } = await compile(directory);
  let understood = 0;
  for (const line of text.split("\n")) {
    const found = ERROR_LINES.map((pattern) => pattern.exec(line)?.groups).find(Boolean);
    if (!found) continue;
    const file = [directory, scratch]
      .map((base) => resolve(base, found.file))
      .find((path) => placed.has(path));
    if (!file) continue;
    understood++;
    if (/^NG8001: 'app-/.test(found.message)) continue; // the reader's own component
    const example = placed.get(file);
    // A completed TypeScript example has one line added at the top.
    const inFile = Number(found.line) - 1;
    const at = example.component
      ? example.componentLine + inFile
      : Math.max(example.line, example.line + inFile - 1);
    if (problems.some((problem) => problem.page === example.page && problem.line === at)) continue;
    problems.push({ page: example.page, line: at, message: found.message });
  }
  // Never take a compiler that failed for another reason as "no problems".
  if (status !== 0 && !understood) throw new Error(`The ${language} compiler failed:\n${text}`);
}

const isIn = (language) => (example) => example.language === language;
rmSync(scratch, { recursive: true, force: true });
try {
  await Promise.all([
    checkTemplates(
      "angular",
      ({ source }) => /^\s*template:/m.test(source),
      (directory) => run("ngc", "-p", directory)
    ),
    checkTemplates("vue", isIn("vue"), (directory) => run("vue-tsc", "-p", directory)),
    checkTemplates("svelte", isIn("svelte"), (directory) =>
      run("svelte-check", "--workspace", directory, "--tsconfig", "./tsconfig.json", "--output", "machine")
    ),
  ]);
} finally {
  rmSync(scratch, { recursive: true, force: true });
}

for (const { page, line, message } of problems) console.log(`${page}:${line}\n    ${message}\n`);
const pagesWith = new Set(examples.map(({ page }) => page)).size;
const skipped = all.length - examples.length;
if (problems.length) {
  console.error(`${problems.length} problem(s) in the documentation's examples.`);
  process.exit(1);
}
console.log(
  `${examples.length} examples on ${pagesWith} pages compile${skipped ? `; ${skipped} not checked` : ""}.`
);
