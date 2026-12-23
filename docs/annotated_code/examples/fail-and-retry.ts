import { PathEngine, type PathDefinition } from "@daltonr/pathwrite-core";

let attempts = 0;
const order: PathDefinition = {
  id: "order",
  steps: [
    {
      id: "basket",
      canMoveNext: () => {
        console.log("  guard");
        return true;
      },
      onLeave: () => {
        console.log("  onLeave");
        return { reserved: true };
      },
    },
    {
      id: "payment",
      onEnter: () => {
        console.log("  onEnter");
        if (++attempts < 3) throw new Error("Payment service is down");
      },
    },
  ],
};

const engine = new PathEngine();
await engine.start(order);
const show = () => {
  const { stepId, status, error, data } = engine.snapshot()!;
  console.log(stepId, status, error && `${error.phase}, retries: ${error.retryCount}`, data);
};

await engine.next();
show();
await engine.retry();
show();
await engine.retry();
show();
