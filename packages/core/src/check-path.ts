import type { PathData, PathDefinition, PathStep, StepChoice } from "./index.js";

// The names each part of a definition may have. Typed against the interfaces,
// so that adding a member there and not here does not compile.
const PATH_NAMES: Record<keyof PathDefinition, true> = {
  id: true,
  title: true,
  steps: true,
  subPaths: true,
  onComplete: true,
  onCancel: true,
  confirmCancel: true,
  completionBehaviour: true,
};
const STEP_NAMES: Record<keyof PathStep, true> = {
  id: true,
  title: true,
  meta: true,
  shouldSkip: true,
  canMoveNext: true,
  canMovePrevious: true,
  fieldErrors: true,
  fieldWarnings: true,
  onEnter: true,
  onLeave: true,
  onSubPathComplete: true,
  onSubPathCancel: true,
};
const CHOICE_NAMES: Record<keyof StepChoice, true> = {
  id: true,
  title: true,
  meta: true,
  select: true,
  steps: true,
  shouldSkip: true,
};

type Item = PathStep | StepChoice;

/** Definitions come from plain JavaScript too, so nothing here trusts the types. */
const isObject = (value: unknown): value is object => typeof value === "object" && value !== null;
const isChoice = (item: object): item is StepChoice => "select" in item;
const hasId = (item: { id?: unknown }) => typeof item.id === "string" && item.id.trim() !== "";
const stepsOf = (owner: { steps?: unknown }) =>
  Array.isArray(owner.steps) ? (owner.steps as unknown[]) : [];
const idsOf = (path: PathDefinition) =>
  JSON.stringify(stepsOf(path).map((step) => (isObject(step) ? (step as Item).id : null)));

/** What is wrong with the ids of `steps`, which belong to `owner`. */
function checkSteps(steps: unknown[], owner: string): string[] {
  const problems: string[] = [];
  const seen = new Set<string>();
  const repeated = new Set<string>();
  steps.forEach((step, i) => {
    if (!isObject(step)) {
      problems.push(`Step ${i + 1} of ${owner} is ${String(step)}, not a step.`);
      return;
    }
    const { id } = step as Item;
    if (!hasId(step)) problems.push(`Step ${i + 1} of ${owner} needs an id.`);
    else if (seen.has(id)) repeated.add(id);
    else seen.add(id);
  });
  for (const id of repeated) {
    problems.push(
      `${owner[0].toUpperCase()}${owner.slice(1)} has more than one step with the id "${id}". Each step needs its own id.`
    );
  }
  return problems;
}

/** Every path that `path` leads to through `subPaths`, itself included, and the problems met on the way. */
function collect(path: PathDefinition): { paths: PathDefinition[]; problems: string[] } {
  const paths = [path];
  const problems: string[] = [];
  const byId = new Map([[path.id, path]]);
  const reported = new Set<string>();
  // Goes on over what it adds, so it reaches every depth. A path met before is
  // not added again, so it ends when one lists itself. That is judged by the
  // ids and not by identity: `subPaths` may build its paths anew at each read.
  for (const parent of paths) {
    for (const listed of (parent.subPaths ?? []) as readonly unknown[]) {
      if (!isObject(listed)) {
        problems.push(
          `Path "${parent.id}" lists ${String(listed)} in \`subPaths\`. ` +
            `If two files import each other, use a getter: get subPaths() { return [...]; }`
        );
        continue;
      }
      const subPath = listed as PathDefinition;
      const known = byId.get(subPath.id);
      if (!known) {
        byId.set(subPath.id, subPath);
        paths.push(subPath);
      } else if (idsOf(known) !== idsOf(subPath) && !reported.has(subPath.id)) {
        reported.add(subPath.id);
        problems.push(
          `Two different paths have the id "${subPath.id}". A saved draft could be reopened in the wrong one.`
        );
      }
    }
  }
  return { paths, problems };
}

/**
 * Looks for mistakes in how a path is put together, in it and in every sub-path
 * it lists in `subPaths`. Returns a sentence for each, or `[]` if there are none.
 *
 * `start()` and `startSubPath()` check for the same mistakes and throw, so an
 * app need not call this. It is for a test of a workflow that has no app yet:
 *
 * ```typescript
 * expect(checkPath(claimPath)).toEqual([]);
 * ```
 *
 * It calls none of the path's functions, so it cannot say whether the rules are
 * right, which form a `StepChoice` will select, or whether a step can be
 * reached. Test those by running the path.
 */
export function checkPath<TData extends PathData = PathData>(path: PathDefinition<TData>): string[] {
  if (!isObject(path)) return [`${String(path)} is not a path definition.`];
  const { paths, problems } = collect(path);
  const found = paths.flatMap((each) => {
    const steps = stepsOf(each);
    const name = `path "${each.id}"`;
    return [
      ...(hasId(each) ? [] : ["A path needs an id."]),
      ...(steps.length > 0 ? [] : [`Path "${each.id}" must have at least one step.`]),
      ...checkSteps(steps, name),
      ...steps.filter(isObject).flatMap((step) => {
        if (!isChoice(step)) return [];
        const forms = stepsOf(step);
        return forms.length > 0
          ? checkSteps(forms, `the choice "${step.id}" in ${name}`)
          : [`The choice "${step.id}" in ${name} has no steps to choose from.`];
      }),
    ];
  });
  return [...found, ...problems];
}

const warnedNames = new Set<string>();

function warnAboutNames(item: object, names: object, what: string): void {
  for (const name of Object.keys(item)) {
    if (name in names) continue;
    const key = JSON.stringify([what, name]);
    if (warnedNames.has(key)) continue;
    warnedNames.add(key);
    console.warn(
      `[pathwrite] Pathwrite does not use "${name}" on ${what}. ` +
        `Is it misspelled? Your own notes on a step go in \`meta\`.`
    );
  }
}

/**
 * Throws if `checkPath()` finds a mistake in `path`. Warns, once for each, about
 * a name it does not know, such as `canMoveNxt`: that rule would never run. It is
 * no more than a warning because the path still works, and the extra name may be
 * deliberate.
 */
export function assertPath(path: PathDefinition): void {
  const problems = checkPath(path);
  if (problems.length > 0) throw new Error(problems.join("\n"));
  for (const each of collect(path).paths) {
    const name = `path "${each.id}"`;
    warnAboutNames(each, PATH_NAMES, name);
    for (const step of each.steps) {
      const isAChoice = isChoice(step);
      warnAboutNames(step, isAChoice ? CHOICE_NAMES : STEP_NAMES, `step "${step.id}" of ${name}`);
      if (!isAChoice) continue;
      for (const form of step.steps) warnAboutNames(form, STEP_NAMES, `form "${form.id}" of ${name}`);
    }
  }
}
