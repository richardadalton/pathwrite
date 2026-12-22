import type { PathEngine, PathSnapshot } from "@daltonr/pathwrite-core";
import type { StepInfo } from "./claim-path.ts";

// Connects a conversation to a PathEngine, as the other adapters connect a UI:
// it calls the engine and returns its snapshot. It holds no state and no rules.

export interface Action {
  /** Values for the current step's fields, as if typed into a form. */
  set?: Record<string, string | number | boolean>;
  go?: "next" | "previous" | "retry" | { step: string } | { subPath: string; item?: number };
}

const infoOf = (snapshot: PathSnapshot) => (snapshot.stepMeta ?? {}) as unknown as StepInfo;

function current(engine: PathEngine): PathSnapshot {
  const snapshot = engine.snapshot();
  if (!snapshot) throw new Error("The path is not running.");
  return snapshot;
}

/** Only the person submits: finishing the path is their button, not Claude's. */
export const canSubmit = (snapshot: PathSnapshot) =>
  snapshot.isLastStep && snapshot.nestingLevel === 0 && snapshot.status !== "completed";

export async function act(engine: PathEngine, { set = {}, go }: Action): Promise<void> {
  await engine.settled();
  const { fields = {}, subPaths = {} } = infoOf(current(engine));
  const unknown = Object.keys(set).filter((name) => !Object.hasOwn(fields, name));
  if (unknown.length > 0) {
    throw new Error(`This step has no field named ${unknown.join(", ")}. Nothing was changed.`);
  }
  for (const [name, value] of Object.entries(set)) await engine.setData(name, String(value));

  if (go === "next") {
    if (canSubmit(current(engine)))
      throw new Error("Only the person can submit, with the button on the page.");
    await engine.next();
  } else if (go === "previous") await engine.previous();
  else if (go === "retry") await engine.retry();
  else if (go && "step" in go) await engine.goToStepChecked(go.step);
  else if (go) {
    const subPath = Object.hasOwn(subPaths, go.subPath) ? subPaths[go.subPath] : undefined;
    if (!subPath) throw new Error(`This step has no sub-path named ${go.subPath}.`);
    const { item } = go;
    const start = subPath.edit?.(current(engine).data, item ?? 1);
    await engine.startSubPath(subPath.path, { ...start }, start && item ? { item } : undefined);
  }
  await engine.settled();
}

const summary = (steps: PathSnapshot["steps"]) =>
  steps.map(({ id, title, status }) => ({ id, title: title ?? id, status }));

/** The snapshot as plain data. */
export function view(engine: PathEngine) {
  const snapshot = current(engine);
  const { purpose, fields = {}, subPaths = {} } = infoOf(snapshot);
  return {
    status: snapshot.status,
    path: snapshot.pathId,
    step: { id: snapshot.stepId, title: snapshot.stepTitle, purpose },
    fields,
    subPaths: Object.fromEntries(Object.entries(subPaths).map(([name, { label }]) => [name, label])),
    fieldErrors: snapshot.fieldErrors,
    fieldWarnings: snapshot.fieldWarnings,
    blockingError: snapshot.blockingError,
    error: snapshot.error?.message ?? null,
    data: snapshot.data,
    steps: summary(snapshot.steps),
    outerSteps: snapshot.rootProgress ? summary(snapshot.rootProgress.steps) : null,
    canSubmit: canSubmit(snapshot),
  };
}
