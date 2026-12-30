#!/usr/bin/env node
/**
 * Runs each adapter on the oldest and the newest framework version it says it
 * supports. (Angular needs its own steps: see verify-angular.mjs.)
 *
 *   node scripts/verify-frameworks.mjs              every framework
 *   node scripts/verify-frameworks.mjs react vue    only these
 *
 * The repo's own tests run on whichever version the lockfile has, which is
 * often neither. The versions here come from each package's peer range, so
 * changing the range changes what is tested. The newest is whatever npm has
 * today, so this can fail without a change here: a framework release broke us,
 * which is what it is for.
 *
 * Each version gets a throwaway project outside the workspace, where this:
 *
 *   1. installs the packed adapter, as a consumer does, with that framework;
 *   2. runs the adapter's own tests against the published files;
 *   3. for React Native, runs the tests that use the real React Native too.
 *
 * Set PATHWRITE_KEEP_VERIFY_DIR to keep the projects for a look.
 */
import { spawn } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const readJson = (file) => JSON.parse(readFileSync(file, "utf8"));
/** A test tool, at the version the repo uses. */
const tool = (name) => `${name}@${readJson(join(repoRoot, "node_modules", name, "package.json")).version}`;

const testingReact = [tool("@testing-library/react"), tool("@testing-library/dom")];

/**
 * `framework` is the peer dependency whose range is tested. `packages` gives what to install
 * with it. `sources` are the published folders that the tests run against.
 */
const FRAMEWORKS = {
  react: {
    framework: "react",
    packages: (version) => [`react-dom@${version}`, ...testingReact],
  },
  vue: {
    framework: "vue",
    packages: () => [tool("@vue/test-utils")],
  },
  svelte: {
    framework: "svelte",
    packages: () => [tool("@testing-library/svelte"), tool("@sveltejs/vite-plugin-svelte")],
    plugin: `import { svelte } from "@sveltejs/vite-plugin-svelte";
      import { svelteTesting } from "@testing-library/svelte/vite";
      const plugins = [svelte({ hot: false }), svelteTesting({ autoCleanup: false })];`,
  },
  solid: {
    framework: "solid-js",
    packages: () => [tool("vite-plugin-solid")],
    plugin: `import solid from "vite-plugin-solid"; const plugins = [solid()];`,
    // Vite apps compile the source that the package ships; others load what we compiled.
    sources: ["src", "dist"],
  },
  "react-native": {
    framework: "react-native",
    // React Native names the React it needs.
    packages: async (version) => {
      const range = await npmView(`react-native@${version}`, "peerDependencies.react");
      const react = range.replace(/^\^/, "");
      const preset = await npmView(`@react-native/jest-preset@${version}`, "version").catch(() => null);
      return [
        `react@${react}`,
        `react-dom@${react}`,
        `react-test-renderer@${react}`,
        ...testingReact,
        ...["jest", "@testing-library/react-native"].map(tool),
        `@react-native/babel-preset@${version}`,
        ...(preset ? [`@react-native/jest-preset@${version}`] : []),
      ];
    },
  },
};

/** Runs a command, resolving to its output, or rejecting with it. */
function run(cmd, args, cwd) {
  return new Promise((done, fail) => {
    const child = spawn(cmd, args, { cwd, env: { ...process.env, CI: "1" } });
    let output = "";
    child.stdout.on("data", (chunk) => (output += chunk));
    child.stderr.on("data", (chunk) => (output += chunk));
    child.on("error", fail);
    child.on("close", (code) =>
      code === 0 ? done(output) : fail(new Error(`${cmd} ${args.join(" ")}\n${output}`))
    );
  });
}

async function npmView(spec, field) {
  const value = JSON.parse((await run("npm", ["view", spec, field, "--json"], repoRoot)) || "null");
  if (value === null) throw new Error(`npm has no ${field} for ${spec}`);
  return value;
}

/** The first and last released version in a range such as ">=18.0.0 <20". */
async function ends(name, range) {
  const oldest = /^>=(\d+\.\d+\.\d+) /.exec(range)?.[1];
  if (!oldest) throw new Error(`cannot find the oldest supported version in "${range}"`);
  const number = (version) => version.split(".").map(Number);
  const order = (a, b) => number(a).reduce((sum, n, i) => sum || n - number(b)[i], 0);
  const inRange = [await npmView(`${name}@${range}`, "version")].flat().filter((v) => !v.includes("-"));
  return [oldest, inRange.sort(order).at(-1)];
}

const work = realpathSync(mkdtempSync(join(tmpdir(), "pathwrite-frameworks-")));

async function verify(name, version, tarballs) {
  const { framework, packages, plugin = "const plugins = [];", sources = ["dist"] } = FRAMEWORKS[name];
  const adapter = join(repoRoot, `packages/${name}-adapter`);
  const project = join(work, `${name}-${version}`);
  mkdirSync(project);
  writeFileSync(join(project, "package.json"), JSON.stringify({ name: "verify", type: "module" }));
  await run(
    "npm",
    [
      "install",
      "--no-audit",
      "--no-fund",
      "--loglevel=error",
      ...tarballs,
      `${framework}@${version}`,
      ...(await packages(version)),
      ...["vitest", "vite", "jsdom", "fast-check"].map(tool),
    ],
    project
  );
  const consumer = createRequire(join(project, "package.json"));
  const installed = readJson(join(project, "node_modules", framework, "package.json")).version;
  if (installed !== version) throw new Error(`asked for ${framework} ${version}, got ${installed}`);

  // The tests import "../src", so that is where the published files go.
  for (const source of sources) {
    const published = join(project, `node_modules/@daltonr/pathwrite-${name}`, source);
    cpSync(published, join(project, source, "src"), { recursive: true });
    cpSync(join(adapter, "test"), join(project, source, "test"), { recursive: true });
  }
  cpSync(join(repoRoot, "test-utils"), join(project, "test-utils"), { recursive: true });
  writeFileSync(
    join(project, "vitest.config.mjs"),
    `${plugin}
    export default {
      plugins,
      resolve: { alias: [
        { find: /^#test-utils\\/(.*)$/, replacement: ${JSON.stringify(join(project, "test-utils"))} + "/$1.ts" },
        { find: /^react-native$/, replacement: ${JSON.stringify(join(project, "dist/test/__mocks__/react-native.ts"))} },
      ] },
      test: {
        environment: "node",
        include: ["{src,dist}/test/**/*.test.{ts,tsx}"],
        exclude: ["**/node_modules/**", "**/*.native.test.tsx"],
        server: { deps: { inline: [/@daltonr/] } },
      },
    };`
  );
  const checks = [run("npx", ["--no-install", "vitest", "run"], project)];
  if (name === "react-native") {
    let preset = "react-native";
    try {
      consumer.resolve("@react-native/jest-preset/package.json");
      preset = "@react-native/jest-preset";
    } catch {
      // Until 0.8x the preset was part of React Native.
    }
    writeFileSync(
      join(project, "jest.config.cjs"),
      `module.exports = {
        preset: ${JSON.stringify(preset)},
        testMatch: ["<rootDir>/dist/test/**/*.native.test.tsx"],
        modulePathIgnorePatterns: ["<rootDir>/dist/test/__mocks__"],
        transformIgnorePatterns: ["node_modules/(?!((jest-)?react-native|@react-native(-community)?|@daltonr)/)"],
      };`
    );
    writeFileSync(
      join(project, "babel.config.cjs"),
      `module.exports = { presets: ["module:@react-native/babel-preset"] };`
    );
    checks.push(run("npx", ["--no-install", "jest"], project));
  }
  const outputs = await Promise.all(checks);
  return outputs.map((output) => /Tests:? .*/.exec(output.replace(/\x1b\[\d+m/g, ""))?.[0].trim());
}

try {
  const asked = process.argv.slice(2);
  const names = asked.length ? asked : Object.keys(FRAMEWORKS);
  for (const name of names) if (!FRAMEWORKS[name]) throw new Error(`no framework called "${name}"`);

  // `npm pack` does not build, so what is packed would otherwise be whatever is in dist/.
  const pack = async (dir) => {
    await run("npm", ["run", "build", "-w", `packages/${dir}`], repoRoot);
    const out = await run(
      "npm",
      ["pack", "--silent", `./packages/${dir}`, "--pack-destination", work],
      repoRoot
    );
    return join(work, out.trim().split("\n").pop().trim());
  };
  const core = await pack("core");

  const failures = [];
  // One framework at a time, and its two versions together, to keep the load reasonable.
  for (const name of names) {
    const adapter = await pack(`${name}-adapter`);
    const { framework } = FRAMEWORKS[name];
    const range = readJson(join(repoRoot, `packages/${name}-adapter/package.json`)).peerDependencies[
      framework
    ];
    const versions = await ends(framework, range);
    const results = await Promise.allSettled(
      versions.map((version) => verify(name, version, [core, adapter]))
    );
    results.forEach(({ reason, value }, i) => {
      if (reason) failures.push(name);
      if (reason) console.log(reason.message);
      console.log(`${reason ? "FAIL" : "  ok"}  ${name} ${versions[i]}  ${value?.join(", ") ?? ""}`);
    });
  }
  if (failures.length) process.exitCode = 1;
} finally {
  if (process.env.PATHWRITE_KEEP_VERIFY_DIR) console.log(`kept in ${work}`);
  else rmSync(work, { recursive: true, force: true });
}
