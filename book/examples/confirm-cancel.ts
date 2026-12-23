import { confirmThenCancel, PathEngine, type PathDefinition } from "@daltonr/pathwrite-core";

const claim: PathDefinition = {
  id: "claim",
  confirmCancel: "Discard this claim?",
  steps: [{ id: "what-happened" }, { id: "review" }],
};

const engine = new PathEngine();
await engine.start(claim);

let answer: (yes: boolean) => void = () => {};
const dialog = (message: string) => {
  console.log("asked:", message);
  return new Promise<boolean>((resolve) => (answer = resolve));
};

const asking = confirmThenCancel(engine, dialog);
await engine.restart(); // somebody starts over while the question is open
answer(true); // this "yes" was about the old run
await asking;
console.log("after a late yes:", engine.snapshot()?.stepId);

const again = confirmThenCancel(engine, dialog);
answer(true);
await again;
console.log("after a yes in time:", engine.snapshot());
