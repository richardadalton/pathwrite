import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import fc from "fast-check";
import { PathEngine, type PathData, type PathDefinition } from "@daltonr/pathwrite-core";
import {
  createApplicationPath,
  INITIAL_DATA,
  type ApplicationServices,
} from "@daltonr/pathwrite-demo-workflow-job-application";
import { createClaimPath, demoPolicies } from "@daltonr/pathwrite-demo-workflow-insurance-claim";
import { act, submit, view, type ConversationOptions, type StepGuide, type ToolInput } from "../src/index";

const today = new Date().toISOString().slice(0, 10);

async function converse(path: PathDefinition, options: ConversationOptions, data: PathData = {}) {
  const engine = new PathEngine();
  await engine.start(path, data);
  const go = async (input: ToolInput) => {
    await act(engine, input, options);
    return view(engine, options);
  };
  return {
    engine,
    look: () => view(engine, options),
    go,
    next: (set?: ToolInput["set"]) => go({ set, go: "next" }),
    jump: (step: string, set?: ToolInput["set"]) => go({ set, go: "step", step }),
    open: (sub_path: string, item?: number) => go({ go: "sub_path", sub_path, item }),
  };
}

// The insurance claim describes its own fields and checks itself at the end.
const newClaim = () => createClaimPath(demoPolicies(0));
const start = () => converse(newClaim(), { jumps: true });

// The job application is a workflow written for forms, used as it is: what a
// conversation needs to know about its steps is given from outside.
const services: ApplicationServices = {
  getRoles: async () => [],
  checkEligibility: async (years) =>
    years < 2 ? { eligible: false, reason: "Too few years." } : { eligible: true },
  requiresCoverLetter: async (role) => role === "eng",
};
const newApplication = () => createApplicationPath(services) as PathDefinition;
const applicationOptions: ConversationOptions = {
  steps: {
    "job-application:role": { fields: { roleId: { label: "Role", options: ["eng", "pm"] } } },
    "job-application:experience": {
      fields: { yearsExperience: { label: "Years" }, skills: { label: "Skills" } },
    },
    "job-application:cover-letter": { fields: { coverLetter: { label: "Letter" } } },
  },
};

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

// The job application has an async shouldSkip, which the engine warns about at each start.
beforeEach(() => void vi.spyOn(console, "warn").mockImplementation(() => undefined));
afterEach(() => {
  for (const [message] of vi.mocked(console.warn).mock.calls) expect(message).toMatch(/async shouldSkip/);
  vi.restoreAllMocks();
});

describe("a workflow that describes itself", () => {
  it("adds each vehicle with a sub-path, and asks for the police when a driver did not stop", async () => {
    const { go, next, open, jump } = await atIncident();
    await next(incident("collision"));
    expect((await next({ account: "Hit from behind", otherVehicles: 2 })).step.id).toBe("vehicles");
    expect((await open("add")).outerSteps).not.toBeNull();
    await next({ description: "White van", stopped: "no", registration: "unknown" });
    expect((await next({ damage: "Dented door" })).step.id).toBe("vehicles");
    expect((await go({ go: "next" })).fieldErrors).toEqual({ otherVehicles: "1 added, but there were 2." });
    await open("add");
    await next({ description: "Golf", stopped: "yes", registration: "12-D-1" });
    await next({ driverName: "Ann" });
    await next({ damage: "Scratched" });
    expect((await go({ go: "next" })).step.id).toBe("police");

    // Changing the van to one that stopped means the police are not needed.
    await jump("vehicles");
    await open("change", 1);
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
    const { engine, look, next, jump } = await atIncident();
    await next(incident("glass"));
    await next({ pane: "windscreen" });
    expect((await next({ canDrive: "yes" })).canSubmit).toBe(true);
    await jump("incident");
    await jump("review", { incidentType: "theft" });
    await submit(engine);
    expect(look()).toMatchObject({
      status: "idle",
      blockingError: expect.stringMatching(/"The details" is not/),
    });
  });

  it("lets only the person submit, and refuses fields the step does not have", async () => {
    const { engine, look, go, next } = await atIncident();
    await expect(go({ set: { policy: "free" } })).rejects.toThrow(/no field named policy/);
    await next(incident("glass"));
    await next({ pane: "windscreen" });
    await next({ canDrive: "yes" });
    await expect(go({ go: "next" })).rejects.toThrow(/Only the person/);
    await submit(engine);
    expect(look().status).toBe("completed");
  });
});

describe("a sub-path that changes something", () => {
  const vehicles = [{ description: "Van" }, { description: "Bus" }];
  const atVehicles = async () => {
    const it = await start();
    await it.engine.setData("vehicles", vehicles);
    await it.engine.setData("incidentType", "collision");
    await it.engine.setData("otherVehicles", "2");
    await it.engine.goToStep("vehicles");
    return it;
  };

  it("starts from the item asked for, or the first, and remembers which it was", async () => {
    for (const [item, place, description] of [
      [2, 2, "Bus"],
      [undefined, 1, "Van"],
    ] as const) {
      const { engine, open } = await atVehicles();
      const startSubPath = vi.spyOn(engine, "startSubPath");
      expect((await open("change", item)).data.description).toBe(description);
      expect(startSubPath.mock.calls[0][2]).toEqual({ item: place });
    }
  });

  it("refuses an item that is not there", async () => {
    const { look, open } = await atVehicles();
    await expect(open("change", 3)).rejects.toThrow(/no item 3/);
    expect(look().path).toBe("insurance-claim");
  });
});

describe("a workflow written for forms, unmodified", () => {
  it("runs from start to submission with a guide given from outside", async () => {
    const { engine, look, go, next } = await converse(newApplication(), applicationOptions, INITIAL_DATA);
    expect(look().fields.roleId.options).toEqual(["eng", "pm"]);
    await expect(go({ go: "previous" })).rejects.toThrow(/first step/);
    expect((await next({ roleId: "pm" })).step.id).toBe("experience");
    expect((await next({ yearsExperience: 1, skills: "Planning" })).step.id).toBe("eligibility");
    expect((await next()).blockingError).toBe("Too few years.");
    await expect(go({ go: "step", step: "experience" })).rejects.toThrow(/no jumps/);
    await go({ go: "previous" });
    await next({ yearsExperience: 5 });
    expect((await next()).canSubmit).toBe(true);
    await submit(engine);
    expect(look()).toMatchObject({ status: "completed", data: { roleId: "pm", yearsExperience: "5" } });
  });

  it("adds a guide to what the path says of itself", async () => {
    const steps: Record<string, StepGuide> = { "insurance-claim:safety": { purpose: "Be calm." } };
    const { look } = await converse(newClaim(), { steps });
    expect(look().step.purpose).toBe("Be calm.");
    expect(Object.keys(look().fields)).toEqual(["anyoneHurt", "safeNow"]);
  });
});

// The path definitions are the only source of rules here: whatever a random
// conversation submitted is walked through a fresh engine with next(), which
// must accept it.
describe("never submits what the path itself would refuse", () => {
  const accepts = async (path: PathDefinition, data: PathData) => {
    const engine = new PathEngine();
    await engine.start(path, data);
    for (let i = 0; i < 20 && engine.snapshot()?.status === "idle"; i++) await engine.next();
    return engine.snapshot()?.status === "completed";
  };
  const values: Record<string, string[]> = {
    otherVehicles: ["0", "1", "2", "lots"],
    peopleHurt: ["1", "2"],
    number: ["1", "2"],
    policyNumber: ["1001", "1002", "9999"],
    incidentDate: [today, "2026-01-05", "2999-01-01", "yesterday"],
    phone: ["0870000000", "12"],
    policeReference: ["PC-1", "none"],
    yearsExperience: ["1", "5", "lots"],
    coverLetter: ["short", "I would love to work with you."],
  };

  /** Up to 60 random tool calls. Returns the data, if it was submitted. */
  async function wander(
    path: PathDefinition,
    options: ConversationOptions,
    random: () => number,
    data?: PathData
  ) {
    const { engine, look, go } = await converse(path, options, data);
    const from = <T>(list: readonly T[]) => list[random() % list.length];
    for (let i = 0; i < 60 && look().status !== "completed"; i++) {
      const now = look();
      const set: Record<string, string> = {};
      for (const [name, field] of Object.entries(now.fields)) {
        if (random() % 10 > 0) set[name] = from(field.options ?? values[name] ?? ["text"]);
      }
      const roll = random() % 20;
      const subPaths = Object.keys(now.subPaths);
      if (now.canSubmit && roll > 5) await submit(engine);
      else if (subPaths.length > 0 && roll > 8) {
        await go({ set, go: "sub_path", sub_path: from(subPaths), item: (random() % 2) + 1 }).catch(
          (error: Error) => expect(error.message).toMatch(/no item/)
        );
      } else if (roll < 2 && now.canJump) await go({ set, go: "step", step: from(now.steps).id });
      else if (roll < 3) await go({ set, go: "previous" }).catch(() => undefined);
      else if (!now.canSubmit) await go({ set, go: "next" });
    }
    return look().status === "completed" ? look().data : undefined;
  }

  it("for the insurance claim, its sub-paths included", async () => {
    let submitted = 0;
    let withSubPaths = 0;
    const subPathOf = (path: PathDefinition, step: string, name: string) =>
      (path.steps.find((item) => item.id === step)!.meta as StepGuide).subPaths![name].path;
    await fc.assert(
      fc.asyncProperty(fc.infiniteStream(fc.nat(999)), async (numbers) => {
        const path = newClaim();
        const data = await wander(newClaim(), { jumps: true }, () => numbers.next().value as number);
        if (!data) return;
        submitted++;
        expect(await accepts(path, data)).toBe(true);
        const items: [PathDefinition, PathData][] = [
          ...((data.vehicles ?? []) as PathData[]).map((item): [PathDefinition, PathData] => [
            subPathOf(path, "vehicles", "add"),
            item,
          ]),
          ...((data.injured ?? []) as PathData[]).map((item): [PathDefinition, PathData] => [
            subPathOf(path, "injuries", "add"),
            item,
          ]),
        ];
        if (data.recovery) items.push([subPathOf(path, "drivable", "arrange"), data.recovery as PathData]);
        if (items.length > 0) withSubPaths++;
        for (const [subPath, item] of items) expect(await accepts(subPath, item)).toBe(true);
      }),
      { numRuns: 600 }
    );
    expect(submitted).toBeGreaterThan(100);
    expect(withSubPaths).toBeGreaterThan(50);
    // 600 conversations take about 5 s on CI, which is Vitest's default limit.
  }, 30_000);

  it("for the job application", async () => {
    let submitted = 0;
    await fc.assert(
      fc.asyncProperty(fc.infiniteStream(fc.nat(999)), async (numbers) => {
        const random = () => numbers.next().value as number;
        const data = await wander(newApplication(), applicationOptions, random, INITIAL_DATA);
        if (!data) return;
        submitted++;
        expect(await accepts(newApplication(), data)).toBe(true);
      }),
      { numRuns: 300 }
    );
    expect(submitted).toBeGreaterThan(100);
  });
});
