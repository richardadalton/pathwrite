import { PathEngine, type PathDefinition } from "@daltonr/pathwrite-core";

let finishSaving = () => {};
const saving = new Promise<void>((resolve) => (finishSaving = resolve));

const profile: PathDefinition = {
  id: "profile",
  steps: [
    {
      id: "details",
      onLeave: async () => {
        await saving;
        return { status: "saved" };
      },
    },
    { id: "done" },
  ],
};

const engine = new PathEngine();
await engine.start(profile, { name: "Ada", status: "draft" });

const moving = engine.next();
await engine.setData("name", "Ada Lovelace"); // typed while the save is running
await engine.setData("status", "editing");
finishSaving();
await moving;

console.log(engine.snapshot()!.stepId, engine.snapshot()!.data);
