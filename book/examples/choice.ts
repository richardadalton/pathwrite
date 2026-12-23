import { PathEngine, type PathDefinition } from "@daltonr/pathwrite-core";

const account: PathDefinition = {
  id: "account",
  steps: [
    { id: "type" },
    {
      id: "details",
      select: ({ data }) => (data.type === "company" ? "company-form" : "person-form"),
      steps: [
        { id: "person-form", title: "About you" },
        { id: "company-form", title: "About your company" },
      ],
    },
  ],
};

const engine = new PathEngine();
const show = () => {
  const { stepId, formId, stepTitle } = engine.snapshot()!;
  console.log(stepId, "|", formId, "|", stepTitle);
};

await engine.start(account, { type: "person" });
await engine.next();
show();

await engine.setData("type", "company");
show(); // still the form that was chosen on entry

await engine.previous();
await engine.next();
show();
