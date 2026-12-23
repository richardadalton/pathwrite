import { PathEngine, type PathDefinition } from "@daltonr/pathwrite-core";

let answer = () => {};
const survey: PathDefinition = {
  id: "survey",
  steps: [
    {
      id: "first",
      onLeave: () => {
        console.log("leaving first");
        return new Promise<void>((resolve) => (answer = resolve));
      },
    },
    { id: "second", onEnter: () => console.log("entered second") },
  ],
};

const engine = new PathEngine();
await engine.start(survey, { answers: 0 });
await engine.setData("answers", 3);

const moving = engine.next();
await new Promise((resolve) => setTimeout(resolve, 5)); // onLeave is now waiting
await engine.restart(); // the user presses "Start over"
answer(); // the old onLeave finishes, too late
await moving;

console.log(engine.snapshot()!.stepId, engine.snapshot()!.data);
