import { PathEngine, type PathDefinition } from "@daltonr/pathwrite-core";

const address: PathDefinition = {
  id: "address",
  steps: [{ id: "find" }, { id: "confirm" }],
};
const signup: PathDefinition = {
  id: "signup",
  steps: [
    { id: "name" },
    { id: "company", shouldSkip: ({ data }) => data.kind !== "business" },
    { id: "delivery" },
    { id: "review" },
  ],
};

const engine = new PathEngine();
const show = () => {
  const s = engine.snapshot()!;
  const steps = s.steps.map((step) => step.id).join(", ");
  console.log(
    `${s.pathId}/${s.stepId}  step ${s.stepIndex + 1} of ${s.stepCount}  level ${s.nestingLevel}  [${steps}]`
  );
};

await engine.start(signup, { kind: "person" });
show();
await engine.next();
show();
await engine.startSubPath(address);
show();
