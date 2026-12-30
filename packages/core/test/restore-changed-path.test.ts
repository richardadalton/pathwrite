import { describe, expect, it } from "vitest";
import { captureExpectedConsole } from "#test-utils/console";
import { PathEngine } from "@daltonr/pathwrite-core";
import type { PathDefinition, PathStep, SerializedPathState, StepChoice } from "@daltonr/pathwrite-core";

type Item = string | PathStep | StepChoice;
const claim = (...steps: Item[]): PathDefinition => ({
  id: "claim",
  steps: steps.map((step) => (typeof step === "string" ? { id: step } : step)),
});
/** What a store does to a state. */
const saved = (engine: PathEngine) => JSON.parse(JSON.stringify(engine.exportState())) as SerializedPathState;

/** A draft left on "photos". */
async function draftOnPhotos() {
  const engine = new PathEngine();
  await engine.start(claim("policy", "damage", "photos", "review"), { cost: 0 });
  await engine.next();
  await engine.setData("cost", 900);
  await engine.next();
  return saved(engine);
}

describe("a draft of a path whose steps have changed since", () => {
  it.each<[string, string[], string]>([
    ["nothing changed", ["policy", "damage", "photos", "review"], "photos"],
    ["a step was added before it", ["policy", "contact", "damage", "photos", "review"], "photos"],
    ["a step was removed before it", ["damage", "photos", "review"], "photos"],
    ["the steps were put in another order", ["photos", "review", "damage", "policy"], "photos"],
    ["its step was removed", ["policy", "damage", "review"], "damage"],
    [
      "its step was removed and another added in its place",
      ["policy", "damage", "video", "review"],
      "damage",
    ],
    ["its step and the one before were removed", ["policy", "review"], "policy"],
    ["every step up to it was removed", ["contact", "review"], "contact"],
  ])("%s", async (_change, steps, opensOn) => {
    const engine = PathEngine.fromState(await draftOnPhotos(), { claim: claim(...steps) });
    expect(engine.snapshot()).toMatchObject({ stepId: opensOn, status: "idle", data: { cost: 900 } });
  });

  it("goes on from there, by the rules of the changed path", async () => {
    const steps: Item[] = [
      "policy",
      { id: "damage", canMoveNext: ({ data }) => Number(data.cost) > 1000 },
      "review",
    ];
    const engine = PathEngine.fromState(await draftOnPhotos(), { claim: claim(...steps) });
    await engine.next();
    expect(engine.snapshot()?.stepId).toBe("damage");
    await engine.setData("cost", 2000);
    await engine.next();
    expect(engine.snapshot()?.stepId).toBe("review");
  });

  it("does not go back to a step that was skipped", async () => {
    const skipped: PathStep = { id: "injuries", shouldSkip: ({ data }) => !data.injured };
    const engine = new PathEngine();
    await engine.start(claim("policy", skipped, "photos", "review"));
    await engine.next();
    const state = saved(engine);
    const open = (...steps: Item[]) =>
      PathEngine.fromState(state, { claim: claim(...steps) }).snapshot()?.stepId;
    expect(open("policy", skipped, "review")).toBe("policy");
    expect(open(skipped, "review")).toBe("review"); // no visited step is left
  });

  it("goes back by the order of the path, and not by when each step was visited", async () => {
    const engine = new PathEngine();
    await engine.start(claim("policy", "damage", "photos", "review"));
    for (let i = 0; i < 3; i++) await engine.next();
    await engine.goToStep("damage");
    const restored = PathEngine.fromState(saved(engine), { claim: claim("policy", "photos", "review") });
    expect(restored.snapshot()?.stepId).toBe("policy"); // "photos" and "review" are ahead of the user
  });

  it("forgets what belonged to the removed step", async () => {
    const blocked: PathStep = {
      id: "photos",
      canMoveNext: () => ({ allowed: false, reason: "Add a photo" }),
    };
    const engine = new PathEngine();
    await engine.start(claim("damage", blocked, "review"));
    await engine.next();
    await engine.setData("note", "x");
    await engine.next();
    expect(engine.snapshot()).toMatchObject({ blockingError: "Add a photo", isDirty: true });

    const state = saved(engine);
    const same = PathEngine.fromState(state, { claim: claim("damage", blocked, "review") });
    expect(same.snapshot()).toMatchObject({ stepId: "photos", blockingError: "Add a photo", isDirty: true });
    const changed = PathEngine.fromState(state, { claim: claim("damage", "review") });
    expect(changed.snapshot()).toMatchObject({ stepId: "damage", blockingError: null, isDirty: false });
  });

  it("finds a StepChoice by its own id, whichever form it shows", async () => {
    const address: StepChoice = {
      id: "address",
      select: ({ data }) => String(data.country),
      steps: [{ id: "us" }, { id: "ie" }],
    };
    const engine = new PathEngine();
    await engine.start(claim("policy", address, "review"), { country: "ie" });
    await engine.next();
    const restored = PathEngine.fromState(saved(engine), {
      claim: claim("contact", "policy", address, "review"),
    });
    expect(restored.snapshot()).toMatchObject({ stepId: "address", formId: "ie" });
  });
});

describe("a draft with a sub-path open", () => {
  const results: string[] = [];
  const takesResult = (id: string): PathStep => ({ id, onSubPathComplete: () => void results.push(id) });
  const witness: PathDefinition = { id: "witness", steps: [{ id: "name" }, { id: "phone" }] };

  async function draftInWitness() {
    const engine = new PathEngine();
    await engine.start(claim("policy", "damage", takesResult("witnesses"), "review"), { cost: 900 });
    await engine.next();
    await engine.next();
    await engine.startSubPath(witness, { name: "Ada" });
    await engine.next();
    results.length = 0;
    return saved(engine);
  }

  it("reopens it, and gives the result to the step that opened it, if steps were added before both", async () => {
    const engine = PathEngine.fromState(await draftInWitness(), {
      claim: claim("contact", "policy", "damage", takesResult("witnesses"), "review"),
      witness: { ...witness, steps: [{ id: "relation" }, ...witness.steps] },
    });
    expect(engine.snapshot()).toMatchObject({ pathId: "witness", stepId: "phone", nestingLevel: 1 });
    await engine.next();
    expect(results).toEqual(["witnesses"]);
    expect(engine.snapshot()).toMatchObject({ pathId: "claim", stepId: "witnesses" });
  });

  it("closes it with a warning if the step that opened it was removed", async () => {
    const warnings = captureExpectedConsole(['no longer has the step "witnesses"']);
    const engine = PathEngine.fromState(await draftInWitness(), {
      claim: claim("policy", takesResult("damage"), "review"),
      witness,
    });
    expect(warnings).toHaveLength(1);
    expect(engine.snapshot()).toMatchObject({
      pathId: "claim",
      stepId: "damage",
      nestingLevel: 0,
      status: "idle",
      data: { cost: 900 },
    });
    await engine.next();
    expect(engine.snapshot()?.stepId).toBe("review");
    expect(results).toEqual([]);
    await engine.restart();
    expect(engine.snapshot()).toMatchObject({ pathId: "claim", stepId: "policy", data: { cost: 900 } });
  });
});
