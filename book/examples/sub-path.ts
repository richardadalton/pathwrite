import { PathEngine, type PathDefinition } from "@daltonr/pathwrite-core";

const addDriver: PathDefinition = {
  id: "add-driver",
  steps: [{ id: "driver-name" }, { id: "licence" }],
};

const policy: PathDefinition = {
  id: "policy",
  steps: [
    {
      id: "drivers",
      onSubPathComplete: (id, result, { data }, meta) => {
        console.log("  hook:", id, "finished for slot", meta?.slot);
        return { drivers: [...(data.drivers as string[]), result.name as string] };
      },
      onSubPathCancel: (id) => console.log("  hook:", id, "cancelled"),
    },
    { id: "quote" },
  ],
};

const engine = new PathEngine();
await engine.start(policy, { drivers: ["Ada"] });
engine.subscribe((event) => {
  if (event.type === "resumed") console.log("resumed", event.resumedPathId, event.snapshot.data);
  else if (event.type === "stateChanged" && !event.snapshot.pending)
    console.log(event.cause, event.snapshot.pathId, event.snapshot.stepId, event.snapshot.data);
});

await engine.startSubPath(addDriver, { name: "" }, { slot: 2 });
await engine.setData("name", "Grace");
await engine.next();
await engine.next();

await engine.startSubPath(addDriver, { name: "" }, { slot: 3 });
await engine.previous(); // Back on its first step
