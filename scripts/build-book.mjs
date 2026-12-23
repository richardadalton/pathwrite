// Builds the annotated code book from docs/annotated_code/chapters/*.md.
//
//   npm run book          write docs/annotated_code/dist/pathwrite-code-book.html and .pdf
//   npm run book:check    everything except writing the files
//   npm run book:accept   as book, after re-reading the passages about changed code
//
// The code in the book is never pasted in. A chapter names it, and it is read
// from the source each time:
//
//   ```source packages/core/src/index.ts PathEngine._navigate
//   from: text on the first line wanted     (both optional)
//   to: text on the last line wanted
//   ```
//
//   ```example navigation-trace             (type-checked, run, shown with its output)
//   ```
//
// A name or text that no longer matches fails the build. So does code that has
// changed since its passage was last read: docs/annotated_code/book.lock.json holds a hash of
// each excerpt and each example's output.
import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { Marked } from "marked";
import ts from "typescript";

const root = resolve(fileURLToPath(new URL("..", import.meta.url)));
const at = (...parts) => join(root, ...parts);
/** The packages an example may import, and where their source is. */
const PACKAGES = {
  "@daltonr/pathwrite-core": "packages/core/src",
  "@daltonr/pathwrite-store": "packages/store/src",
  "@daltonr/pathwrite-conversation": "apps/conversation-adapter/src",
  "@daltonr/pathwrite-demo-workflow-insurance-claim":
    "apps/shared-workflows/demo-workflow-insurance-claim/src",
};
const BOOK = "docs/annotated_code";
const LOCK = at(BOOK, "book.lock.json");
const check = process.argv.includes("--check");
const accept = process.argv.includes("--accept");

const problems = [];
const hashes = {};
const record = (key, text) => {
  hashes[key] = createHash("sha256").update(text).digest("hex").slice(0, 16);
};
const escape = (text) => text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

// ---------------------------------------------------------------------------
// Code
// ---------------------------------------------------------------------------

const classifier = ts.createClassifier();
const CLASSES = {
  [ts.TokenClass.Keyword]: "k",
  [ts.TokenClass.Comment]: "c",
  [ts.TokenClass.StringLiteral]: "s",
  [ts.TokenClass.NumberLiteral]: "n",
};

/** One <span class="line"> per line, numbered from `first` when given. */
function highlight(lines, first) {
  let state = ts.EndOfLineState.None;
  return lines
    .map((line, i) => {
      const { entries, finalLexState } = classifier.getClassificationsForLine(line, state, true);
      state = finalLexState;
      let html = "";
      let offset = 0;
      for (const { length, classification } of entries) {
        const text = escape(line.slice(offset, offset + length));
        html += CLASSES[classification] ? `<span class="${CLASSES[classification]}">${text}</span>` : text;
        offset += length;
      }
      html += escape(line.slice(offset));
      const number = first === undefined ? "" : `<span class="number">${first + i}</span>`;
      return `<span class="line">${number}${html || " "}</span>`;
    })
    .join("");
}

const dedent = (lines) => {
  const indent = Math.min(...lines.filter((l) => l.trim()).map((l) => l.match(/^ */)[0].length));
  return lines.map((l) => l.slice(indent));
};

/** The script of a .vue or .svelte file, with every other line blank so that line numbers still match. */
const scriptOf = (text) => {
  const [before, script] = text.split(/(?<=<script[^>]*>)|(?=<\/script>)/);
  return before.replace(/.*/g, "") + script;
};

const parsed = new Map();
function parse(file) {
  if (!parsed.has(file)) {
    let text = readFileSync(at(file), "utf8");
    if (/\.(vue|svelte)$/.test(file)) text = scriptOf(text);
    parsed.set(file, ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true));
  }
  return parsed.get(file);
}

const nameOf = (node) =>
  ts.isConstructorDeclaration(node) ? "constructor" : (node.name?.text ?? node.name?.getText?.());

/** The declaration called `name`: "PathEngine", "PathEngine.next" or "isStepChoice". */
function findDeclaration(file, name) {
  const source = parse(file);
  const [outer, member] = name.split(".");
  const declarations = source.statements.flatMap((s) =>
    ts.isVariableStatement(s)
      ? s.declarationList.declarations.map((d) => [d.name.getText(), s])
      : [[nameOf(s), s]]
  );
  let found = declarations.filter(([n]) => n === outer).map(([, node]) => node);
  if (member) found = found.flatMap((node) => (node.members ?? []).filter((m) => nameOf(m) === member));
  if (found.length !== 1) throw new Error(`${file} has ${found.length} declarations named ${name}`);
  return found[0];
}

function sourceExcerpt(file, name, options) {
  const source = parse(file);
  const node = findDeclaration(file, name);
  const lineOf = (position) => source.getLineAndCharacterOfPosition(position).line;
  const all = source.text.split("\n");
  const start = lineOf(node.getStart());
  const end = lineOf(node.getEnd());
  let [first, last] = [start, end];

  if (options.from) {
    const hits = [];
    for (let i = start; i <= end; i++) if (all[i].includes(options.from)) hits.push(i);
    if (hits.length !== 1)
      throw new Error(`${name}: "from: ${options.from}" matches ${hits.length} lines, not 1`);
    first = hits[0];
  }
  if (options.to) {
    last = first;
    while (last <= end && !all[last].includes(options.to)) last++;
    if (last > end) throw new Error(`${name}: "to: ${options.to}" matches nothing after line ${first + 1}`);
  }

  const lines = dedent(all.slice(first, last + 1));
  record(
    `${file} ${name} ${[options.from, options.to].filter(Boolean).join(" … ")}`.trim(),
    lines.join("\n")
  );
  const part = first > start || last < end ? " (part)" : "";
  return (
    `<figure class="code${lines.length <= 25 ? " short" : ""}"><figcaption><b>${escape(name)}</b>${part}` +
    `<span>${file}:${first + 1}</span></figcaption>` +
    `<pre><code>${highlight(lines, first + 1)}</code></pre></figure>`
  );
}

// ---------------------------------------------------------------------------
// Examples: real programs, run against the packages' source
// ---------------------------------------------------------------------------

const exampleFiles = () => readdirSync(at(BOOK, "examples")).filter((f) => f.endsWith(".ts"));

function typeCheckExamples() {
  const program = ts.createProgram(
    exampleFiles().map((f) => at(BOOK, "examples", f)),
    {
      noEmit: true,
      strict: true,
      skipLibCheck: true,
      target: ts.ScriptTarget.ES2022,
      module: ts.ModuleKind.ES2022,
      moduleResolution: ts.ModuleResolutionKind.Bundler,
      baseUrl: root,
      paths: Object.fromEntries(Object.entries(PACKAGES).map(([name, src]) => [name, [`${src}/index.ts`]])),
      types: ["node"],
    }
  );
  for (const d of ts.getPreEmitDiagnostics(program)) {
    const where = d.file
      ? `${d.file.fileName}:${d.file.getLineAndCharacterOfPosition(d.start).line + 1} `
      : "";
    problems.push(where + ts.flattenDiagnosticMessageText(d.messageText, " "));
  }
}

const work = mkdtempSync(join(tmpdir(), "pathwrite-book-"));
writeFileSync(join(work, "package.json"), '{ "type": "module" }');
const folderOf = (name) => name.split("/")[1];
/** Transpiles a file into the work folder, pointing its package imports at the transpiled source. */
const compile = (from, to) => {
  const { outputText } = ts.transpileModule(readFileSync(from, "utf8"), {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ES2022 },
  });
  const linked = outputText
    .replace(/(["'])(@daltonr\/[\w-]+)\1/g, (whole, _, name) =>
      PACKAGES[name] ? JSON.stringify(pathToFileURL(join(work, folderOf(name), "index.js")).href) : whole
    )
    .replace(/( from ["']\.\/[\w-]+)(["'])/g, "$1.js$2");
  mkdirSync(dirname(join(work, to)), { recursive: true });
  writeFileSync(join(work, to), linked);
};
for (const [name, src] of Object.entries(PACKAGES))
  for (const f of readdirSync(at(src)).filter((f) => f.endsWith(".ts") && !f.endsWith(".d.ts")))
    compile(at(src, f), join(folderOf(name), f.replace(/ts$/, "js")));

const used = new Set();
function example(name) {
  const file = at(BOOK, "examples", `${name}.ts`);
  if (!existsSync(file)) throw new Error(`there is no ${BOOK}/examples/${name}.ts`);
  used.add(`${name}.ts`);
  compile(file, `${name}.js`);
  const run = spawnSync(process.execPath, [join(work, `${name}.js`)], { encoding: "utf8", timeout: 10_000 });
  if (run.status !== 0 || run.stderr) throw new Error(`example ${name} failed: ${run.stderr || run.signal}`);
  const code = readFileSync(file, "utf8").trimEnd();
  record(`example ${name}`, code);
  record(`example ${name} output`, run.stdout);
  return (
    `<figure class="code example"><figcaption><b>Example</b><span>${BOOK}/examples/${name}.ts</span></figcaption>` +
    `<pre><code>${highlight(code.split("\n"))}</code></pre>` +
    `<figcaption class="output"><b>It prints</b></figcaption>` +
    `<pre class="output"><code>${escape(run.stdout.trimEnd())}</code></pre></figure>`
  );
}

// ---------------------------------------------------------------------------
// Chapters
// ---------------------------------------------------------------------------

function render(file) {
  const contents = [];
  const slug = file.replace(/^\d+-|\.md$/g, "");
  const attempt = (make) => {
    try {
      return make();
    } catch (error) {
      problems.push(`${file}: ${error.message}`);
      return "";
    }
  };
  const marked = new Marked({
    renderer: {
      code({ text, lang = "" }) {
        const [kind, ...args] = lang.split(/\s+/);
        if (kind === "source") {
          const options = Object.fromEntries(
            text
              .split("\n")
              .filter(Boolean)
              .map((line) => line.match(/^(from|to): (.*)$/)?.slice(1) ?? ["bad", line])
          );
          return attempt(() => {
            if (options.bad) throw new Error(`"${options.bad}" is neither "from: …" nor "to: …"`);
            return sourceExcerpt(args[0], args[1], options);
          });
        }
        if (kind === "example") return attempt(() => example(args[0]));
        const body = kind === "ts" ? highlight(text.split("\n")) : escape(text);
        return `<figure class="code"><pre><code>${body}</code></pre></figure>`;
      },
      heading({ tokens, depth }) {
        const title = this.parser.parseInline(tokens);
        const id =
          depth === 1
            ? slug
            : `${slug}-${title
                .replace(/<[^>]*>/g, "")
                .toLowerCase()
                .replace(/[^a-z0-9]+/g, "-")}`;
        if (depth <= 2) contents.push({ depth, id, title });
        return `<h${depth} id="${id}">${title}</h${depth}>\n`;
      },
    },
  });
  const html = marked.parse(readFileSync(at(BOOK, "chapters", file), "utf8"));
  return { contents, html: `<section class="chapter">${html}</section>` };
}

const version = JSON.parse(readFileSync(at("packages/core/package.json"), "utf8")).version;
typeCheckExamples();
const chapters = readdirSync(at(BOOK, "chapters"))
  .filter((f) => f.endsWith(".md"))
  .sort()
  .map(render);
rmSync(work, { recursive: true, force: true });
for (const f of exampleFiles())
  if (!used.has(f)) problems.push(`${BOOK}/examples/${f} is not used by any chapter`);

const lock = existsSync(LOCK) ? JSON.parse(readFileSync(LOCK, "utf8")) : {};
if (accept && problems.length === 0) {
  const sorted = Object.fromEntries(Object.entries(hashes).sort(([a], [b]) => (a < b ? -1 : 1)));
  writeFileSync(LOCK, JSON.stringify(sorted, null, 2) + "\n");
} else {
  for (const key of new Set([...Object.keys(hashes), ...Object.keys(lock)])) {
    if (hashes[key] === lock[key]) continue;
    const what = !lock[key] ? "is new" : !hashes[key] ? "is no longer in the book" : "has changed";
    problems.push(`${key} ${what}. Re-read the passage about it, then run: npm run book:accept`);
  }
}
if (problems.length > 0) {
  console.error(`The book was not built:\n${problems.map((p) => `  - ${p}`).join("\n")}`);
  process.exit(1);
}

const toc = chapters
  .flatMap((c) => c.contents)
  .map(({ depth, id, title }) => `<li class="depth-${depth}"><a href="#${id}">${title}</a></li>`)
  .join("\n");
const html = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>Pathwrite: the annotated code</title>
<style>${readFileSync(at(BOOK, "book.css"), "utf8")}</style>
</head>
<body>
<header class="cover">
<h1>Pathwrite</h1>
<p>The annotated code</p>
<p class="edition">Built from the source of version ${version}.</p>
</header>
<nav class="contents" aria-label="Contents"><h2>Contents</h2><ol>${toc}</ol></nav>
<main>${chapters.map((c) => c.html).join("\n")}</main>
</body>
</html>
`;

if (check) {
  console.log(
    `The book matches the source: ${chapters.length} chapters, ${Object.keys(hashes).length} pieces of code and output.`
  );
} else {
  mkdirSync(at(BOOK, "dist"), { recursive: true });
  const out = at(BOOK, "dist/pathwrite-code-book.html");
  writeFileSync(out, html);
  console.log(`Wrote ${out}`);
  const chrome = [
    process.env.CHROME_PATH,
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
    "/usr/bin/google-chrome",
    "/usr/bin/chromium",
  ].find((path) => path && existsSync(path));
  if (!chrome) {
    console.log("No PDF: set CHROME_PATH to Chrome or Chromium to make one.");
  } else {
    const pdf = out.replace(/html$/, "pdf");
    const profile = mkdtempSync(join(tmpdir(), "pathwrite-book-chrome-"));
    try {
      execFileSync(
        chrome,
        [
          "--headless",
          "--disable-gpu",
          "--no-first-run",
          `--user-data-dir=${profile}`,
          "--no-pdf-header-footer",
          `--print-to-pdf=${pdf}`,
          pathToFileURL(out).href,
        ],
        { stdio: "pipe", timeout: 60_000 }
      );
    } finally {
      rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
    }
    console.log(`Wrote ${pdf}`);
  }
}
