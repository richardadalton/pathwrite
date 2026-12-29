// Tests for the motor claim. There is no browser here, only the workflow.
import { PathEngine } from "./vendor/pathwrite.js";
import {
  createClaimWorkflow,
  blankClaim,
  blankVehicle,
  vehicle,
} from "./claim-workflow.js";

const crash = {
  kind: "crash",
  vehicles: [{ owner: "mine", damage: "front" }],
  hurt: "no",
};

async function start(answers, coverLimit = async () => 25000) {
  const engine = new PathEngine();
  await engine.start(createClaimWorkflow({ coverLimit }), {
    ...blankClaim,
    ...answers,
  });
  return engine;
}

/** Goes as far as these answers allow, and lists the steps on the way. */
async function route(answers) {
  const engine = await start({
    police: "AB12",
    care: "doctor",
    visit: "tue",
    ...answers,
  });
  const steps = [];
  while (
    engine.snapshot() &&
    steps.at(-1) !== engine.snapshot().stepId
  ) {
    steps.push(engine.snapshot().stepId);
    await engine.next();
  }
  return steps.join(" > ");
}

export default ({ test, expect }) => {
  test("Broken glass takes three steps", async () => {
    expect(await route({ kind: "glass" })).toBe(
      "kind > amount > review",
    );
  });

  test("A theft needs a crime report", async () => {
    expect(await route({ kind: "theft" })).toBe(
      "kind > police > amount > review",
    );
  });

  test("An injury adds medical care", async () => {
    const steps = await route({ ...crash, hurt: "yes" });
    expect(steps).toBe(
      "kind > vehicles > hurt > care > amount > review",
    );
  });

  test("Over €10,000 needs an assessor", async () => {
    const steps = await route({ kind: "glass", amount: 10500 });
    expect(steps).toBe("kind > amount > visit > review");
  });

  test("Over the policy limit is refused", async () => {
    const engine = await start({ kind: "glass", amount: 30000 });
    await engine.next();
    await engine.next();
    expect(engine.snapshot().stepId).toBe("amount");
    expect(engine.snapshot().blockingError).toBe(
      "Your policy covers up to €25,000.",
    );
  });

  test("A vehicle's answers come back to the claim", async () => {
    const engine = await start({ kind: "crash" });
    await engine.next();
    await engine.startSubPath(vehicle, {
      ...blankVehicle,
      owner: "mine",
      damage: "side",
    });
    await engine.next(); // whose car, and the insurer step is skipped
    await engine.next(); // damage
    expect(engine.snapshot().stepId).toBe("vehicles");
    expect(engine.snapshot().data.vehicles[0].damage).toBe("side");
  });

  test("A half-finished vehicle can be reopened", async () => {
    const engine = await start({ kind: "crash" });
    await engine.next();
    await engine.startSubPath(vehicle, {
      ...blankVehicle,
      owner: "theirs",
    });
    await engine.next();
    const saved = JSON.parse(JSON.stringify(engine.exportState()));
    const claim = createClaimWorkflow({
      coverLimit: async () => 25000,
    });
    const reopened = PathEngine.fromState(saved, { claim });
    expect(reopened.snapshot().stepId).toBe("insurer");
  });

  test("An outage loses nothing, and can be retried", async () => {
    let calls = 0;
    const engine = await start(
      { kind: "glass", amount: 900 },
      async () => {
        if (++calls === 1) throw new Error("Policy service is down");
        return 25000;
      },
    );
    await engine.next();
    await engine.next();
    expect(engine.snapshot().status).toBe("error");
    expect(engine.snapshot().data.amount).toBe(900);
    await engine.retry();
    expect(engine.snapshot().stepId).toBe("review");
  });
};
