import { PathEngine, type PathDefinition, type RestoreKeyValue } from "@daltonr/pathwrite-core";

const details: PathDefinition = { id: "details", steps: [{ id: "personal" }, { id: "roles" }] };
const outer = new PathEngine();
await outer.start({
  id: "onboarding",
  steps: [
    {
      id: "details",
      fieldErrors: ({ data }) => {
        const inner = (data.details as RestoreKeyValue | undefined)?.data;
        return { _: inner?.jobTitle ? undefined : "Job title is needed (Roles tab)." };
      },
    },
    { id: "confirm" },
  ],
});

// What a nested shell does with restoreKey="details".
const inner = new PathEngine();
inner.subscribe((event) => {
  if (event.type !== "stateChanged") return;
  void outer.setData("details", { data: event.snapshot.data, serializedState: inner.exportState() });
});
await inner.start(details);

await outer.next();
console.log(outer.snapshot()!.stepId, outer.snapshot()!.fieldErrors);

await inner.goToStep("roles");
await inner.setData("jobTitle", "Nurse");
await outer.next();
console.log(outer.snapshot()!.stepId);

// The user presses Back, and a new nested shell appears.
await outer.previous();
const { serializedState } = outer.snapshot()!.data.details as RestoreKeyValue;
const again = PathEngine.fromState(serializedState, { details }).snapshot()!;
console.log(again.stepId, again.data);
