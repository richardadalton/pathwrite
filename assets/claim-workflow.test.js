// Tests for the motor claim. There is no browser here, only the workflow.
import { PathEngine } from "./vendor/pathwrite.js";
import {
  createClaimWorkflow,
  blankClaim,
  blankVehicle,
  vehicle,
} from "./claim-workflow.js";

const policies = { coverLimit: async () => 25000 };

export default ({ test, expect }) => {
  test("Broken glass takes three steps", async () => {
    const engine = new PathEngine();
    await engine.start(createClaimWorkflow(policies), {
      ...blankClaim,
      kind: "glass",
    });
    await engine.next();
    await engine.next();
    expect(engine.snapshot().stepId).toBe("review");
    const steps = engine.snapshot().steps.map((s) => s.id);
    expect(steps).toEqual(["kind", "amount", "review"]);
  });

  test("A theft needs a crime report", async () => {
    const engine = new PathEngine();
    await engine.start(createClaimWorkflow(policies), {
      ...blankClaim,
      kind: "theft",
    });
    await engine.next();
    expect(engine.snapshot().stepId).toBe("police");
    expect(engine.snapshot().fieldErrors.police).toBe(
      "Enter the reference. Anything will do here.",
    );
  });

  test("An injury adds medical care", async () => {
    const engine = new PathEngine();
    await engine.start(createClaimWorkflow(policies), {
      ...blankClaim,
      kind: "crash",
      hurt: "yes",
    });
    await engine.goToStep("hurt");
    await engine.next();
    expect(engine.snapshot().stepId).toBe("care");
  });

  test("Over €10,000 needs an assessor", async () => {
    const engine = new PathEngine();
    await engine.start(createClaimWorkflow(policies), {
      ...blankClaim,
      kind: "glass",
      amount: 10500,
    });
    await engine.next();
    await engine.next();
    expect(engine.snapshot().stepId).toBe("visit");
  });

  test("Over the policy limit is refused", async () => {
    const engine = new PathEngine();
    await engine.start(createClaimWorkflow(policies), {
      ...blankClaim,
      kind: "glass",
      amount: 30000,
    });
    await engine.next();
    await engine.next();
    expect(engine.snapshot().stepId).toBe("amount");
    expect(engine.snapshot().blockingError).toBe(
      "Your policy covers up to €25,000.",
    );
  });

  test("A vehicle's answers come back to the claim", async () => {
    const engine = new PathEngine();
    await engine.start(createClaimWorkflow(policies), {
      ...blankClaim,
      kind: "crash",
    });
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
    const claim = createClaimWorkflow(policies);
    const engine = new PathEngine();
    await engine.start(claim, { ...blankClaim, kind: "crash" });
    await engine.next();
    await engine.startSubPath(vehicle, {
      ...blankVehicle,
      owner: "theirs",
    });
    await engine.next();
    const saved = JSON.parse(JSON.stringify(engine.exportState()));
    const reopened = PathEngine.fromState(saved, { claim });
    expect(reopened.snapshot().stepId).toBe("insurer");
  });

  test("An outage loses nothing, and can be retried", async () => {
    let down = true;
    const coverLimit = async () => {
      if (down) throw new Error("Policy service is down");
      return 25000;
    };
    const engine = new PathEngine();
    await engine.start(createClaimWorkflow({ coverLimit }), {
      ...blankClaim,
      kind: "glass",
      amount: 900,
    });
    await engine.next();
    await engine.next();
    expect(engine.snapshot().status).toBe("error");
    expect(engine.snapshot().data.amount).toBe(900);
    down = false;
    await engine.retry();
    expect(engine.snapshot().stepId).toBe("review");
  });
};
