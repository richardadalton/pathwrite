import { PathEngine, type PathDefinition } from "@daltonr/pathwrite-core";

let online = false;
const claim: PathDefinition = {
  id: "claim",
  steps: [
    { id: "welcome-back", shouldSkip: ({ data }) => !data.returning },
    {
      id: "policy",
      onEnter: async () => {
        if (!online) throw new Error("Could not load your policies");
        return { policies: 2 };
      },
    },
  ],
};

const engine = new PathEngine();
engine.subscribe((event) => {
  if (event.type !== "stateChanged") return;
  const { stepId, status, pending, data } = event.snapshot;
  console.log(event.cause, "|", stepId, "|", pending?.phase ?? status, "|", data);
});

const starting = engine.start(claim);
console.log("before the first event:", engine.snapshot());
await starting;

online = true;
await engine.retry();
