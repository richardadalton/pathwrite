import { PathEngine, type PathDefinition } from "@daltonr/pathwrite-core";

const signup: PathDefinition = {
  id: "signup",
  steps: [
    { id: "name" },
    { id: "company", shouldSkip: ({ data }) => data.kind !== "business" },
    { id: "review" },
  ],
};

const engine = new PathEngine();
const show = () => {
  const { stepId, stepIndex, stepCount } = engine.snapshot()!;
  console.log(`${stepId}, step ${stepIndex + 1} of ${stepCount}`);
};

await engine.start(signup, { kind: "person" });
await engine.next();
show();

await engine.setData("kind", "business"); // corrected on the review step
await engine.previous();
show();
