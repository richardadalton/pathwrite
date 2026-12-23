import { PathEngine, type PathDefinition } from "@daltonr/pathwrite-core";

const quote: PathDefinition = {
  id: "quote",
  steps: [{ id: "car" }, { id: "driver" }],
};

const engine = new PathEngine();
await engine.start(quote, { car: "" });
await engine.setData("car", "Fiat 500");
await engine.next();

const { runId } = engine.snapshot()!;
engine.subscribe((event) => {
  if (event.type !== "stateChanged") return;
  const { stepId, pending, data, runId: now } = event.snapshot;
  const run = now === runId ? "old run" : "new run";
  console.log(run, "|", stepId, "|", pending?.phase ?? "settled", "|", data);
});
await engine.restart();
