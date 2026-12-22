import { describe, expect, it } from "vitest";
import fc from "fast-check";
import { PathEngine, type PathData, type PathDefinition } from "@daltonr/pathwrite-core";
import { act, view, type Action } from "../src/adapter";
import { createClaimPath, type StepInfo } from "../src/claim-path";
import { demoPolicies } from "../src/policies";

const today = new Date().toISOString().slice(0, 10);
const newPath = () => createClaimPath(demoPolicies(0));

async function start() {
  const engine = new PathEngine();
  await engine.start(newPath(), {});
  const go = async (action: Action) => {
    await act(engine, action);
    return view(engine);
  };
  const next = (set: Action["set"]) => go({ set, go: "next" });
  return { engine, go, next };
}

async function atIncident(policyNumber = "1001", hurt = "no") {
  const run = await start();
  await run.next({ anyoneHurt: hurt, safeNow: "yes" });
  expect((await run.next({ policyNumber })).step.id).toBe("incident");
  return run;
}
const incident = (incidentType: string) => ({
  incidentType,
  incidentDate: today,
  incidentPlace: "Main Street",
});

describe("a claim through the adapter", () => {
  it("adds each vehicle with a sub-path, and asks for the police when a driver did not stop", async () => {
    const { go, next } = await atIncident();
    await next(incident("collision"));
    expect((await next({ account: "Hit from behind", otherVehicles: 2 })).step.id).toBe("vehicles");
    expect((await go({ go: { subPath: "add" } })).outerSteps).not.toBeNull();
    await next({ description: "White van", stopped: "no", registration: "unknown" });
    expect((await next({ damage: "Dented door" })).step.id).toBe("vehicles");
    expect((await go({ go: "next" })).fieldErrors).toEqual({ otherVehicles: "1 added, but there were 2." });
    await go({ go: { subPath: "add" } });
    await next({ description: "Golf", stopped: "yes", registration: "12-D-1" });
    await next({ driverName: "Ann" });
    await next({ damage: "Scratched" });
    expect((await go({ go: "next" })).step.id).toBe("police");

    // Changing the van to one that stopped means the police are not needed.
    await go({ go: { step: "vehicles" } });
    await go({ go: { subPath: "change", item: 1 } });
    await next({ stopped: "yes" });
    await next({ driverName: "Bob" });
    expect((await go({ go: "next" })).data.vehicles).toHaveLength(2);
    expect((await go({ go: "next" })).step.id).toBe("drivable");
  });

  it("refuses what the policy does not cover, and recovers when the lookup fails", async () => {
    const thirdParty = await atIncident("1002");
    expect((await thirdParty.next(incident("theft"))).blockingError).toMatch(/does not cover theft/);

    const { go, next } = await start();
    await next({ anyoneHurt: "no", safeNow: "yes" });
    expect(await next({ policyNumber: "1003" })).toMatchObject({ status: "error", step: { id: "policy" } });
    expect((await go({ go: "retry" })).step.id).toBe("incident");
  });

  it("will not submit a claim whose earlier step was jumped over or changed", async () => {
    const { engine, go, next } = await atIncident();
    await next(incident("glass"));
    await next({ pane: "windscreen" });
    expect((await next({ canDrive: "yes" })).canSubmit).toBe(true);
    await go({ go: { step: "incident" } });
    await go({ set: { incidentType: "theft" }, go: { step: "review" } });
    await engine.next();
    expect(view(engine)).toMatchObject({
      status: "idle",
      blockingError: expect.stringMatching(/"The details" is not/),
    });
  });

  it("lets only the person submit, and refuses fields the step does not have", async () => {
    const { engine, go, next } = await atIncident();
    await expect(go({ set: { policy: "free" } })).rejects.toThrow(/no field named policy/);
    await next(incident("glass"));
    await next({ pane: "windscreen" });
    await next({ canDrive: "yes" });
    await expect(go({ go: "next" })).rejects.toThrow(/Only the person/);
    await engine.next();
    expect(view(engine).status).toBe("completed");
  });

  // The path definition is the only source of rules here too: whatever was
  // submitted is walked through a fresh engine with next(), which must accept it.
  it("never submits a claim the path itself would refuse", async () => {
    const accepts = async (path: PathDefinition, data: PathData) => {
      const engine = new PathEngine();
      await engine.start({ ...path, completionBehaviour: "stayOnFinal" }, data);
      for (let i = 0; i < 20 && engine.snapshot()?.status === "idle"; i++) await engine.next();
      return engine.snapshot()?.status === "completed";
    };
    const values: Record<string, fc.Arbitrary<string>> = {
      otherVehicles: fc.constantFrom("0", "1", "2", "lots"),
      peopleHurt: fc.constantFrom("1", "2"),
      number: fc.constantFrom("1", "2"),
      policyNumber: fc.constantFrom("1001", "1002", "9999"),
      incidentDate: fc.constantFrom(today, "2026-01-05", "2999-01-01", "yesterday"),
      phone: fc.constantFrom("0870000000", "12"),
      policeReference: fc.constantFrom("PC-1", "none"),
    };
    let submitted = 0;
    let withSubPaths = 0;
    const property = fc.asyncProperty(fc.infiniteStream(fc.nat(999)), async (numbers) => {
      const pick = () => numbers.next().value as number;
      const { engine } = await start();
      for (let i = 0; i < 60 && view(engine).status !== "completed"; i++) {
        const now = view(engine);
        const set: Record<string, string> = {};
        for (const [name, field] of Object.entries(now.fields)) {
          if (pick() % 10 === 0) continue;
          const arbitrary = field.options
            ? fc.constantFrom(...field.options)
            : (values[name] ?? fc.constant("text"));
          set[name] = fc.sample(arbitrary, { numRuns: 1, seed: pick() })[0];
        }
        const roll = pick() % 20;
        const names = Object.keys(now.subPaths);
        const ids = [...now.steps].map((step) => step.id);
        if (now.canSubmit && roll > 5) await engine.next();
        else if (names.length > 0 && roll > 8) {
          await act(engine, { set, go: { subPath: names[pick() % names.length], item: (pick() % 2) + 1 } });
        } else if (roll < 2) await act(engine, { set, go: { step: ids[pick() % ids.length] } });
        else if (roll < 3) await act(engine, { set, go: "previous" });
        else if (!now.canSubmit) await act(engine, { set, go: "next" });
      }
      if (view(engine).status !== "completed") return;
      submitted++;
      const { data } = view(engine);
      const path = newPath();
      expect(await accepts(path, data)).toBe(true);
      const info = (id: string) => path.steps.find((step) => step.id === id)?.meta as unknown as StepInfo;
      const items: [string, string, PathData][] = [
        ...((data.vehicles as PathData[]) ?? []).map((item): [string, string, PathData] => [
          "vehicles",
          "add",
          item,
        ]),
        ...((data.injured as PathData[]) ?? []).map((item): [string, string, PathData] => [
          "injuries",
          "add",
          item,
        ]),
        ...(data.recovery ? [["drivable", "arrange", data.recovery] as [string, string, PathData]] : []),
      ];
      if (items.length > 0) withSubPaths++;
      for (const [step, name, item] of items)
        expect(await accepts(info(step).subPaths![name].path, item)).toBe(true);
    });
    await fc.assert(property, { numRuns: 600 });
    expect(submitted).toBeGreaterThan(100);
    expect(withSubPaths).toBeGreaterThan(50);
  });
});
