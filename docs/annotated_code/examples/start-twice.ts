import { PathEngine, type PathDefinition } from "@daltonr/pathwrite-core";

const booking: PathDefinition = {
  id: "booking",
  steps: [
    {
      id: "dates",
      onEnter: async ({ data }) => {
        console.log("loading dates for", data.room);
        await new Promise((resolve) => setTimeout(resolve, 5));
        return { loadedFor: data.room };
      },
    },
  ],
};

const engine = new PathEngine();
await Promise.all([engine.start(booking, { room: "A" }), engine.start(booking, { room: "B" })]);
const { nestingLevel, data } = engine.snapshot()!;
console.log(nestingLevel, data);
