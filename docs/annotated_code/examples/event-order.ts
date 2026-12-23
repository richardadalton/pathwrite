import { PathEngine, type PathDefinition } from "@daltonr/pathwrite-core";

const survey: PathDefinition = { id: "survey", steps: [{ id: "one" }] };

const engine = new PathEngine();
await engine.start(survey, { count: 1 });

engine.subscribe((event) => {
  if (event.type !== "stateChanged") return;
  const { count } = event.snapshot.data;
  console.log("first subscriber sees", count);
  if (count === 2) {
    void engine.setData("count", 3); // acts from inside an event
    console.log("first subscriber carries on");
  }
});
engine.subscribe((event) => {
  if (event.type === "stateChanged") console.log("second subscriber sees", event.snapshot.data.count);
});

await engine.setData("count", 2);
