import { PathEngine, type PathDefinition } from "@daltonr/pathwrite-core";

const claim: PathDefinition = {
  id: "claim",
  steps: [
    { id: "policy" },
    { id: "injuries", shouldSkip: ({ data }) => !data.injured },
    {
      id: "photos",
      onLeave: () => {
        throw new Error("Upload failed");
      },
    },
    { id: "review" },
  ],
};

const before = new PathEngine();
await before.start(claim, { injured: false });
await before.next();
await before.next(); // fails
const saved = JSON.stringify(before.exportState());

const after = PathEngine.fromState(JSON.parse(saved), { claim });

for (const engine of [before, after]) {
  const { stepId, stepIndex, stepCount, status, runId, hasAttemptedNext } = engine.snapshot()!;
  console.log({ stepId, stepIndex, stepCount, status, runId, hasAttemptedNext });
}
await after.restart();
console.log(after.snapshot()!.stepId, after.snapshot()!.data);
