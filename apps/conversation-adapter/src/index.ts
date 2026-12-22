import type { PathData, PathDefinition, PathEngine, PathSnapshot } from "@daltonr/pathwrite-core";

// Connects a conversation to a PathEngine, as the other adapters connect a UI.
// The model works the engine's own actions and reads its snapshot. This holds
// no state and no rules, and knows nothing of any model, protocol or path.

export interface FieldInfo {
  label: string;
  hint?: string;
  options?: readonly string[];
}

export interface SubPathInfo {
  label: string;
  path: PathDefinition;
  /** Set when it changes something already added: item `item`, from 1. The sub-path gets `{ item }` as its meta. */
  edit?: (data: PathData, item: number) => PathData | undefined;
}

/**
 * What a conversation needs to know about a step. A path can describe its data
 * in the step's `meta`; what is given here is added to that, and wins.
 */
export interface StepGuide {
  /** What this step is for, and how to talk about it. */
  purpose?: string;
  fields?: Record<string, FieldInfo>;
  subPaths?: Record<string, SubPathInfo>;
}

export interface ConversationOptions {
  /** Keyed `pathId:stepId`, like a PathShell's step content. For a StepChoice, the inner step's id. */
  steps?: Record<string, StepGuide>;
  /**
   * Offer a jump to any step. `goToStepChecked()` checks only the step being
   * left, so turn this on only for a path that checks itself at the end.
   */
  jumps?: boolean;
}

/** The tool's input, matching `toolSchema`. */
export interface ToolInput {
  set?: Record<string, string | number | boolean>;
  go?: "next" | "previous" | "retry" | "step" | "sub_path";
  step?: string;
  sub_path?: string;
  item?: number;
}

/** JSON Schema. A host may add properties, such as an id for the run. */
export const toolSchema = {
  type: "object",
  properties: {
    set: {
      type: "object",
      additionalProperties: { type: ["string", "number", "boolean"] },
      description: 'Values for the current step, by field name, for example {"fieldName": "value"}.',
    },
    go: { type: "string", enum: ["next", "previous", "retry", "step", "sub_path"] },
    step: { type: "string", description: 'With go "step": the id of the step to go to.' },
    sub_path: { type: "string", description: 'With go "sub_path": its name in subPaths.' },
    item: {
      type: "integer",
      minimum: 1,
      description: "With a sub-path that changes something in a list: its place, from 1.",
    },
  },
} as const;

/** How to use the tool, for its description. A host adds what the path is about. */
export const toolInstructions = `
You are the form. A workflow engine decides the steps and checks the answers; you talk to the person and work the form for them.

Each call can fill in fields of the current step (set), then move (go). Usually do both at once: set what the person told you and go "next". Every result is the engine's state afterwards:
- step and fields: what to ask for now. Where a field has options, set one of them exactly.
- fieldErrors: what still stops this step. blockingError: why a move was refused. Explain these in plain words; they cannot be argued away.
- fieldWarnings: tell the person, but they do not stop anything.
- error: something failed on the server. Offer to go "retry".
- subPaths: extra forms this step can open. While one is open, outerSteps shows the main steps. Finishing its last step returns to the step that opened it, and "previous" on its first step abandons it.
- steps: where they are. To correct an earlier answer, go back to its step, set it, then go "next" through the steps after it. When canJump is true, go "step" reaches it directly.

People tell the whole story at once. Remember what they said and fill it in when its step comes up, making several calls in a row without asking again for anything they already told you. Only ever set what they said: never guess. Ask one or two short questions at a time, and read back names, numbers and dates that may have been misheard.

When canSubmit is true, read the answers back briefly and ask the person to submit. You cannot submit for them. It is submitted only when status is "completed".`.trim();

function current(engine: PathEngine): PathSnapshot {
  const snapshot = engine.snapshot();
  if (!snapshot) throw new Error("The path is not running.");
  return snapshot;
}

function guideTo(snapshot: PathSnapshot, { steps = {} }: ConversationOptions): StepGuide {
  const described = (snapshot.stepMeta ?? {}) as StepGuide;
  return { ...described, ...steps[`${snapshot.pathId}:${snapshot.formId ?? snapshot.stepId}`] };
}

const canSubmit = (snapshot: PathSnapshot) =>
  snapshot.isLastStep && snapshot.nestingLevel === 0 && snapshot.status !== "completed";

const summary = (steps: PathSnapshot["steps"]) =>
  steps.map(({ id, title, status }) => ({ id, title: title ?? id, status }));

export type ConversationView = ReturnType<typeof view>;

/** The snapshot as plain data. */
export function view(engine: PathEngine, options: ConversationOptions = {}) {
  const snapshot = current(engine);
  const { purpose, fields = {}, subPaths = {} } = guideTo(snapshot, options);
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
    canJump: options.jumps === true,
    canSubmit: canSubmit(snapshot),
  };
}

/** Runs one tool call. Throws, having changed nothing it should not, when the step does not offer what is asked. */
export async function act(engine: PathEngine, input: ToolInput, options: ConversationOptions = {}) {
  await engine.settled();
  const { fields = {}, subPaths = {} } = guideTo(current(engine), options);
  const unknown = Object.keys(input.set ?? {}).filter((name) => !Object.hasOwn(fields, name));
  if (unknown.length > 0) {
    throw new Error(`This step has no field named ${unknown.join(", ")}. Nothing was changed.`);
  }
  for (const [name, value] of Object.entries(input.set ?? {})) await engine.setData(name, String(value));

  const snapshot = current(engine);
  switch (input.go) {
    case "next":
      if (canSubmit(snapshot)) throw new Error("Only the person can submit.");
      await engine.next();
      break;
    case "previous":
      // As in a PathShell: Back on the first step would cancel the whole path.
      if (snapshot.isFirstStep && snapshot.nestingLevel === 0) throw new Error("This is the first step.");
      await engine.previous();
      break;
    case "retry":
      await engine.retry();
      break;
    case "step":
      if (!options.jumps) throw new Error('This path has no jumps. Use "previous" and "next".');
      await engine.goToStepChecked(input.step ?? "");
      break;
    case "sub_path": {
      const name = input.sub_path ?? "";
      if (!Object.hasOwn(subPaths, name)) throw new Error(`This step has no sub-path named "${name}".`);
      const { path, edit } = subPaths[name];
      if (!edit) {
        await engine.startSubPath(path, {});
        break;
      }
      const item = input.item ?? 1;
      const existing = edit(snapshot.data, item);
      if (!existing) throw new Error(`There is no item ${item} to change.`);
      await engine.startSubPath(path, { ...existing }, { item });
    }
  }
  await engine.settled();
}

/** The person's own Submit button. */
export async function submit(engine: PathEngine): Promise<void> {
  await engine.settled();
  if (canSubmit(current(engine))) await engine.next();
}
