import { PathEngine, type PathDefinition } from "@daltonr/pathwrite-core";

let online = false;
const claim: PathDefinition = {
  id: "claim",
  steps: [
    {
      id: "existing-policy",
      shouldSkip: () => {
        if (!online) throw new Error("Could not check for a policy");
        return true;
      },
    },
    { id: "details" },
  ],
};

const engine = new PathEngine();
const show = () => {
  const { stepId, status, error } = engine.snapshot()!;
  console.log(stepId, "|", status, "|", error?.message);
};

await engine.start(claim);
show();

online = true;
await engine.retry();
show();
