#!/usr/bin/env node
/**
 * Runs the Angular adapter on the oldest or the newest Angular it says it
 * supports: `node scripts/verify-angular.mjs oldest`, or `newest`.
 *
 * The repo builds and tests against the last release of the oldest supported
 * major, because a library has to be compiled with the oldest compiler its
 * users may have. This covers both ends of the peer range: the first release
 * in it, and the one new projects start on. It takes the versions from the
 * range, so raising the range raises what is tested.
 *
 * In a throwaway project outside the workspace, with that Angular installed, it:
 *
 *   1. installs the packed adapter, as a consumer does;
 *   2. links it with Angular's linker, the step of a production build that
 *      turns a published library into code for the app's own Angular version;
 *   3. runs the adapter's test suite against the linked code;
 *   4. compiles the Angular demos against it, with `strictTemplates`.
 *
 * Set PATHWRITE_KEEP_VERIFY_DIR to keep the project for a look.
 */
import { execFileSync, spawn } from "node:child_process";
import {
  cpSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const adapter = join(repoRoot, "packages/angular-adapter");
const readJson = (file) => JSON.parse(readFileSync(file, "utf8"));
const installed = (name) => readJson(join(repoRoot, "node_modules", name, "package.json")).version;
const run = (cmd, args, cwd) =>
  execFileSync(cmd, args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "inherit"] });

const range = readJson(join(adapter, "package.json")).peerDependencies["@angular/core"];
const limit = /<(\d+)$/.exec(range);
if (!limit) throw new Error(`cannot find the newest supported Angular in the peer range "${range}"`);
const end = process.argv[2] ?? "newest";
if (end !== "oldest" && end !== "newest") throw new Error(`"${end}" is neither "oldest" nor "newest"`);
const wanted = end === "oldest" ? /^>=(\S+)/.exec(range)[1] : `^${Number(limit[1]) - 1}.0.0`;

const work = realpathSync(mkdtempSync(join(tmpdir(), "pathwrite-angular-")));
console.log(`Angular ${wanted}, the ${end} in "${range}", in ${work}\n`);

/** Runs a command, resolving to its output and whether it passed. */
const check = (name, args) =>
  new Promise((done) => {
    const child = spawn("npx", ["--no-install", ...args], { cwd: work });
    let output = "";
    child.stdout.on("data", (chunk) => (output += chunk));
    child.stderr.on("data", (chunk) => (output += chunk));
    child.on("error", (error) => done({ name, ok: false, output: String(error) }));
    child.on("close", (code) => done({ name, ok: code === 0, output }));
  });

try {
  // `npm pack` does not build, so what is packed would otherwise be whatever is in dist/.
  const tarballs = ["core", "store", "angular-adapter"].map((dir) => {
    run("npm", ["run", "build", "-w", `packages/${dir}`], repoRoot);
    const out = run(
      "npm",
      ["pack", "--silent", join(repoRoot, "packages", dir), "--pack-destination", work],
      work
    );
    return `./${out.trim().split("\n").pop().trim()}`;
  });

  writeFileSync(join(work, "package.json"), JSON.stringify({ name: "verify-angular", type: "module" }));
  const angular = [
    "core",
    "common",
    "forms",
    "compiler",
    "compiler-cli",
    "platform-browser",
    "platform-browser-dynamic",
  ].map((name) => `@angular/${name}@${wanted}`);
  const tools = ["vitest", "jsdom", "fast-check"].map((name) => `${name}@${installed(name)}`);
  const install = (...packages) =>
    run("npm", ["install", "--no-audit", "--no-fund", "--loglevel=error", ...packages], work);
  install(...tarballs, ...angular, ...tools, "rxjs@^7");

  // npm does not install optional peers, so ask Angular which versions it accepts.
  const consumer = createRequire(join(work, "package.json"));
  const peer = (from, name) => `${name}@${consumer(`${from}/package.json`).peerDependencies[name]}`;
  install(peer("@angular/core", "zone.js"), peer("@angular/compiler-cli", "typescript"));

  // Link the installed adapter into adapter/src, where the tests look for it.
  const linkerFile = consumer.resolve("@angular/compiler-cli/linker/babel");
  const { default: linker } = await import(pathToFileURL(linkerFile).href);
  // The linker accepts only the Babel its own package depends on.
  const babel = await import(pathToFileURL(createRequire(linkerFile).resolve("@babel/core")).href);
  mkdirSync(join(work, "adapter/src"), { recursive: true });
  for (const file of ["index.js", "shell.js"]) {
    const filename = join(work, "node_modules/@daltonr/pathwrite-angular/dist", file);
    const { code } = babel.transformSync(readFileSync(filename, "utf8"), {
      filename,
      configFile: false,
      babelrc: false,
      compact: false,
      plugins: [linker],
    });
    if (code.includes("ɵɵngDeclare")) throw new Error(`the linker left declarations in ${file}`);
    writeFileSync(join(work, "adapter/src", file), code.replace(/^\/\/# sourceMappingURL=.*$/m, ""));
  }
  cpSync(join(adapter, "test"), join(work, "adapter/test"), { recursive: true });
  cpSync(join(repoRoot, "test-utils"), join(work, "test-utils"), { recursive: true });
  writeFileSync(
    join(work, "vitest.config.mjs"),
    `export default {
      resolve: { alias: [{ find: /^#test-utils\\/(.*)$/, replacement: ${JSON.stringify(join(work, "test-utils"))} + "/$1.ts" }] },
      esbuild: { tsconfigRaw: { compilerOptions: { experimentalDecorators: true, useDefineForClassFields: false } } },
      test: { environment: "node", include: ["adapter/test/**/*.test.ts"] },
    };`
  );

  const demos = join(repoRoot, "apps/angular-demos");
  for (const demo of readdirSync(demos).filter((name) => name.startsWith("demo-"))) {
    cpSync(join(demos, demo, "src"), join(work, "demos", demo), { recursive: true });
  }
  const workflow = "demo-workflow-job-application";
  cpSync(join(repoRoot, "apps/shared-workflows", workflow, "src"), join(work, "workflows", workflow), {
    recursive: true,
  });
  writeFileSync(
    join(work, "tsconfig.json"),
    JSON.stringify({
      compilerOptions: {
        strict: true,
        target: "ES2022",
        module: "ES2022",
        moduleResolution: "bundler",
        lib: ["ES2022", "DOM", "DOM.Iterable"],
        types: [],
        experimentalDecorators: true,
        useDefineForClassFields: false,
        rootDir: ".",
        outDir: "out",
        paths: { [`@daltonr/pathwrite-${workflow}`]: [`./workflows/${workflow}/index.ts`] },
      },
      angularCompilerOptions: { strictTemplates: true },
      include: ["demos/**/*.ts"],
    })
  );

  console.log(`installed Angular ${consumer("@angular/core/package.json").version}`);
  const results = await Promise.all([
    check("the adapter's tests, against the linked package", ["vitest", "run"]),
    check("the demos compile with strictTemplates", ["ngc", "-p", "tsconfig.json"]),
  ]);
  for (const { name, ok, output } of results) {
    if (!ok) console.log(output);
    else console.log(/Tests .*/.exec(output)?.[0] ?? "");
    console.log(`${ok ? "  ok  " : "FAIL  "}${name}`);
  }
  if (results.some((result) => !result.ok)) process.exitCode = 1;
} finally {
  if (!process.env.PATHWRITE_KEEP_VERIFY_DIR) rmSync(work, { recursive: true, force: true });
}
