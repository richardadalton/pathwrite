import { PathEngine, type PathDefinition } from "@daltonr/pathwrite-core";

const order: PathDefinition = {
  id: "order",
  steps: [
    { id: "basket", canMoveNext: ({ data }) => !!data.items || { allowed: false, reason: "Add an item" } },
    { id: "gift", shouldSkip: () => true },
    { id: "address", canMoveNext: () => false },
    { id: "pay" },
  ],
};

const engine = new PathEngine();
const show = (what: string) => {
  const { stepId, blockingError, steps } = engine.snapshot()!;
  console.log(what, "|", stepId, "|", blockingError, "|", steps.map((s) => s.id).join(" "));
};

await engine.start(order);
await engine.goToStepChecked("pay");
show("checked");

await engine.setData("items", 1);
await engine.goToStepChecked("pay");
show("checked, with an item");

await engine.goToStep("address");
await engine.goToStep("gift");
show("straight to a skipped step");
