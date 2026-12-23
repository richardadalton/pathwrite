import { PathEngine } from "@daltonr/pathwrite-core";
import { act, view, type ToolInput } from "@daltonr/pathwrite-conversation";
import { createClaimPath, demoPolicies } from "@daltonr/pathwrite-demo-workflow-insurance-claim";

const engine = new PathEngine();
await engine.start(createClaimPath(demoPolicies(0)));

async function call(input: ToolInput) {
  try {
    await act(engine, input);
  } catch (error) {
    console.log("  refused:", (error as Error).message);
  }
  const { step, fields, fieldErrors, blockingError } = view(engine);
  console.log(`${step.id}: asks for ${Object.keys(fields).join(", ")}`);
  for (const reason of [...Object.values(fieldErrors), blockingError])
    if (reason) console.log("  still to do:", reason);
}

await call({});
await call({ set: { anyoneHurt: "no", safeNow: "yes" }, go: "next" });
await call({ set: { policyNumber: "9999" }, go: "next" });
await call({ set: { policyNumber: "1002" }, go: "next" });
await call({
  set: { incidentType: "theft", incidentDate: "2026-01-05", incidentPlace: "Main Street" },
  go: "next",
});
await call({ set: { colour: "red" } });
