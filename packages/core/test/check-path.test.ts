import { describe, expect, it } from "vitest";
import { captureExpectedConsole } from "#test-utils/console";
import { PathEngine, checkPath } from "@daltonr/pathwrite-core";
import type { PathDefinition } from "@daltonr/pathwrite-core";

const steps = (...ids: string[]) => ids.map((id) => ({ id }));
/** A definition as plain JavaScript could write it, with nothing to stop the mistake. */
const untyped = (path: unknown) => path as PathDefinition;

describe("checkPath()", () => {
  it("finds nothing wrong with a sound path", () => {
    const vehicle: PathDefinition = { id: "vehicle", steps: steps("owner", "details") };
    const path: PathDefinition = {
      id: "claim",
      subPaths: [vehicle],
      steps: [
        { id: "details" }, // also a step of the sub-path, which is another path
        { id: "address", select: () => "us", steps: steps("us", "ie") },
        { id: "review" },
      ],
    };
    expect(checkPath(path)).toEqual([]);
  });

  it.each<[string, unknown, string[]]>([
    ["no steps", { id: "p", steps: [] }, ['Path "p" must have at least one step.']],
    ["steps left out", { id: "p" }, ['Path "p" must have at least one step.']],
    ["no path id", { id: "", steps: steps("a") }, ["A path needs an id."]],
    ["a step with no id", { id: "p", steps: [{ id: "a" }, {}] }, ['Step 2 of path "p" needs an id.']],
    ["a blank step id", { id: "p", steps: steps(" ") }, ['Step 1 of path "p" needs an id.']],
    [
      "something that is not a step",
      { id: "p", steps: [{ id: "a" }, false] },
      ['Step 2 of path "p" is false, not a step.'],
    ],
    [
      "a repeated step id, said once however often it is repeated",
      { id: "p", steps: steps("a", "b", "a", "a") },
      ['Path "p" has more than one step with the id "a". Each step needs its own id.'],
    ],
    [
      "a choice with the id of another step",
      { id: "p", steps: [{ id: "a" }, { id: "a", select: () => "x", steps: steps("x") }] },
      ['Path "p" has more than one step with the id "a". Each step needs its own id.'],
    ],
    [
      "a choice with nothing to choose from",
      { id: "p", steps: [{ id: "c", select: () => "x", steps: [] }] },
      ['The choice "c" in path "p" has no steps to choose from.'],
    ],
    [
      "a form repeated inside one choice",
      { id: "p", steps: [{ id: "c", select: () => "x", steps: steps("x", "x") }] },
      ['The choice "c" in path "p" has more than one step with the id "x". Each step needs its own id.'],
    ],
    ["not a path at all", undefined, ["undefined is not a path definition."]],
  ])("reports %s", (_name, path, problems) => {
    expect(checkPath(untyped(path))).toEqual(problems);
  });

  it("reports every mistake at once, in listed sub-paths too, at any depth", () => {
    const deepest: PathDefinition = { id: "deepest", steps: [] };
    const middle: PathDefinition = { id: "middle", steps: steps("m"), subPaths: [deepest] };
    expect(checkPath({ id: "p", steps: steps("a", "a"), subPaths: [middle] })).toEqual([
      'Path "p" has more than one step with the id "a". Each step needs its own id.',
      'Path "deepest" must have at least one step.',
    ]);
  });

  it("allows two choices to offer the same form", () => {
    const choice = (id: string) => ({ id, select: () => "us", steps: steps("us", "ie") });
    expect(checkPath({ id: "p", steps: [choice("home"), choice("billing")] })).toEqual([]);
  });

  it("reports two different sub-paths with one id, but not one that is listed twice", () => {
    const item: PathDefinition = { id: "item", steps: steps("name") };
    const other: PathDefinition = { id: "item", steps: steps("price") };
    const again: PathDefinition = { id: "again", steps: steps("x"), subPaths: [item] };
    expect(checkPath({ id: "p", steps: steps("a"), subPaths: [item, again] })).toEqual([]);
    expect(checkPath({ id: "p", steps: steps("a"), subPaths: [item, other] })).toEqual([
      'Two different paths have the id "item". A saved draft could be reopened in the wrong one.',
    ]);
  });

  it("copes with a path that lists itself, even if it is built anew each time", () => {
    const folder: PathDefinition = {
      id: "folder",
      steps: steps("name"),
      get subPaths() {
        return [folder];
      },
    };
    const makeFolder = (): PathDefinition => ({
      id: "folder",
      steps: steps("name"),
      get subPaths() {
        return [makeFolder()];
      },
    });
    expect(checkPath(folder)).toEqual([]);
    expect(checkPath(makeFolder())).toEqual([]);
  });

  it("explains a sub-path that is undefined because two files import each other", () => {
    expect(checkPath(untyped({ id: "p", steps: steps("a"), subPaths: [undefined] }))).toEqual([
      'Path "p" lists undefined in `subPaths`. ' +
        "If two files import each other, use a getter: get subPaths() { return [...]; }",
    ]);
  });

  it("runs none of the path's functions", () => {
    const fail = () => {
      throw new Error("called");
    };
    const step = { id: "a", shouldSkip: fail, canMoveNext: fail, fieldErrors: fail, onEnter: fail };
    const choice = { id: "c", select: fail, steps: steps("x") };
    expect(checkPath({ id: "p", steps: [step, choice], onComplete: fail })).toEqual([]);
  });
});

describe("a path with a mistake does not start", () => {
  const repeated: PathDefinition = { id: "p", steps: steps("a", "a", "b", "b") };

  it("throws every problem from start()", () => {
    const engine = new PathEngine();
    expect(() => engine.start(repeated)).toThrow(checkPath(repeated).join("\n"));
    expect(engine.snapshot()).toBeNull();
  });

  it("leaves a path that is already active as it was", async () => {
    const engine = new PathEngine();
    await engine.start({ id: "good", steps: steps("one", "two") });
    await engine.next();
    const events: string[] = [];
    engine.subscribe((event) => events.push(event.type));

    expect(() => engine.start(repeated)).toThrow('step with the id "a"');
    expect(() => engine.startSubPath(repeated)).toThrow('step with the id "a"');

    expect(engine.snapshot()).toMatchObject({
      pathId: "good",
      stepId: "two",
      status: "idle",
      nestingLevel: 0,
    });
    expect(events).toEqual([]);
    await engine.restart();
    expect(engine.snapshot()).toMatchObject({ pathId: "good", stepId: "one" });
  });

  it("still reopens a saved draft of one, because fromState() does not check", () => {
    const state = {
      version: 2,
      pathId: "p",
      currentStepId: "b",
      earlierStepIds: ["a"],
      data: { kept: true },
    };
    const engine = PathEngine.fromState(
      { ...state, visitedStepIds: [], pathStack: [], _status: "idle" } as never,
      { p: repeated }
    );
    expect(engine.snapshot()).toMatchObject({ stepId: "b", data: { kept: true } });
  });
});

describe("a name that Pathwrite does not use", () => {
  it("is warned about once, and the path still starts", async () => {
    const warnings = captureExpectedConsole(["Pathwrite does not use"]);
    const path = untyped({
      id: "typo",
      onCompleted: () => {},
      steps: [
        { id: "a", canMoveNxt: () => false },
        { id: "c", canMoveNext: () => false, select: () => "x", steps: [{ id: "x", titel: "X" }] },
      ],
    });
    await new PathEngine().start(path);
    await new PathEngine().start(path);

    expect(warnings.map((w) => /"(\w+)" on (.*?)\. Is/.exec(w)?.slice(1))).toEqual([
      ["onCompleted", 'path "typo"'],
      ["canMoveNxt", 'step "a" of path "typo"'],
      ["canMoveNext", 'step "c" of path "typo"'],
      ["titel", 'form "x" of path "typo"'],
    ]);
  });
});
