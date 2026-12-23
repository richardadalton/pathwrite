import { PathEngine, type PathDefinition } from "@daltonr/pathwrite-core";

const pause = () => new Promise((resolve) => setTimeout(resolve, 5));

const signup: PathDefinition = {
  id: "signup",
  steps: [
    {
      id: "email",
      canMoveNext: async () => {
        await pause(); // ask a server whether the address is free
        return true;
      },
      onLeave: async () => {
        await pause();
        return { emailChecked: true };
      },
    },
    { id: "plan", onEnter: () => ({ plan: "free" }) },
  ],
};

const engine = new PathEngine();
await engine.start(signup, { email: "ada@example.com" });

engine.subscribe((event) => {
  if (event.type !== "stateChanged") return;
  const { stepId, pending, data } = event.snapshot;
  console.log(event.cause, "|", stepId, "|", pending?.phase ?? "settled", "|", Object.keys(data).join(", "));
});
await engine.next();
