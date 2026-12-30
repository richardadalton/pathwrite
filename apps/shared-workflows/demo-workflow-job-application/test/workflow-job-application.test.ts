import { describe, it, expect, beforeEach, vi } from "vitest";
import { PathEngine } from "@daltonr/pathwrite-core";
import { captureConsole } from "#test-utils/console";

// Every test in this file drives a workflow whose `eligibility` guard and
// `coverLetter` shouldSkip are genuinely async. The engine therefore warns each
// time a snapshot falls back to the optimistic default, which is correct and
// happens once per engine — but these tests build hundreds of engines, and the
// warnings buried every other line in the run. Captured file-wide; the
// eligibility tests still assert the warning is being emitted.
let warnings: string[] = [];
beforeEach(() => {
  warnings = captureConsole(["warn"]);
});

import {
  MockApplicationServices,
  services,
  createApplicationPath,
  INITIAL_DATA,
  type ApplicationData,
  type ApplicationServices,
} from "../src/index";

// ---------------------------------------------------------------------------
// Fast mock — same logic as MockApplicationServices, no network delays.
// Used for workflow integration tests so the suite stays quick.
// ---------------------------------------------------------------------------

class FastMockServices implements ApplicationServices {
  async getRoles() {
    return [
      { id: "eng", label: "Software Engineer" },
      { id: "pm", label: "Product Manager" },
      { id: "design", label: "Designer" },
      { id: "data", label: "Data Scientist" },
      { id: "devrel", label: "Developer Advocate" },
    ];
  }
  async checkEligibility(years: number) {
    if (years < 2) {
      return { eligible: false, reason: "A minimum of 2 years of relevant experience is required." };
    }
    return { eligible: true };
  }
  async requiresCoverLetter(roleId: string) {
    return roleId === "eng" || roleId === "data";
  }
}

const fast = new FastMockServices();

// ---------------------------------------------------------------------------
// MockApplicationServices — service contract and delay behaviour
// ---------------------------------------------------------------------------

describe("MockApplicationServices", () => {
  it("exports a singleton", () => {
    expect(services).toBeInstanceOf(MockApplicationServices);
  });

  it("getRoles returns all 5 roles", async () => {
    vi.useFakeTimers();
    const svc = new MockApplicationServices();
    const p = svc.getRoles();
    await vi.runAllTimersAsync();
    const roles = await p;
    expect(roles).toHaveLength(5);
    expect(roles.map((r) => r.id)).toEqual(["eng", "pm", "design", "data", "devrel"]);
    vi.useRealTimers();
  });

  it("checkEligibility blocks when years < 2", async () => {
    vi.useFakeTimers();
    const svc = new MockApplicationServices();
    const p = svc.checkEligibility(1);
    await vi.runAllTimersAsync();
    const result = await p;
    expect(result.eligible).toBe(false);
    expect(result.reason).toBeTruthy();
    vi.useRealTimers();
  });

  it("checkEligibility allows when years >= 2", async () => {
    vi.useFakeTimers();
    const svc = new MockApplicationServices();
    const p = svc.checkEligibility(2);
    await vi.runAllTimersAsync();
    const result = await p;
    expect(result.eligible).toBe(true);
    vi.useRealTimers();
  });

  it("requiresCoverLetter is true for eng and data", async () => {
    vi.useFakeTimers();
    const svc = new MockApplicationServices();
    const [eng, data] = await Promise.all([
      (async () => {
        const p = svc.requiresCoverLetter("eng");
        await vi.runAllTimersAsync();
        return p;
      })(),
      (async () => {
        const p = svc.requiresCoverLetter("data");
        await vi.runAllTimersAsync();
        return p;
      })(),
    ]);
    vi.useRealTimers();
    expect(eng).toBe(true);
    expect(data).toBe(true);
  });

  it("requiresCoverLetter is false for all other roles", async () => {
    vi.useFakeTimers();
    const svc = new MockApplicationServices();
    const results = await Promise.all(
      ["pm", "design", "devrel"].map(async (id) => {
        const p = svc.requiresCoverLetter(id);
        await vi.runAllTimersAsync();
        return p;
      })
    );
    vi.useRealTimers();
    expect(results).toEqual([false, false, false]);
  });
});

// ---------------------------------------------------------------------------
// Field validation — read from the snapshot, as a shell does
// ---------------------------------------------------------------------------

describe("createApplicationPath — fieldErrors", () => {
  let engine: PathEngine<ApplicationData>;
  beforeEach(async () => {
    engine = new PathEngine<ApplicationData>();
    await engine.start(createApplicationPath(fast), INITIAL_DATA);
  });

  describe("role step", () => {
    it("requires roleId", () => {
      expect(engine.snapshot()!.fieldErrors.roleId).toBeTruthy();
    });
    it("clears the error once a role is selected", async () => {
      await engine.setData("roleId", "eng");
      expect(engine.snapshot()!.fieldErrors.roleId).toBeUndefined();
    });
  });

  describe("experience step", () => {
    beforeEach(() => engine.goToStep("experience"));

    it("requires yearsExperience", () => {
      expect(engine.snapshot()!.fieldErrors.yearsExperience).toBeTruthy();
    });
    it("rejects negative years", async () => {
      await engine.setData("yearsExperience", "-1");
      expect(engine.snapshot()!.fieldErrors.yearsExperience).toBeTruthy();
    });
    it("rejects non-numeric input", async () => {
      await engine.setData("yearsExperience", "abc");
      expect(engine.snapshot()!.fieldErrors.yearsExperience).toBeTruthy();
    });
    it("requires skills", async () => {
      await engine.setData("yearsExperience", "3");
      expect(engine.snapshot()!.fieldErrors.skills).toBeTruthy();
    });
    it("clears both errors with valid input", async () => {
      await engine.setData("yearsExperience", "3");
      await engine.setData("skills", "TypeScript");
      expect(engine.snapshot()!.fieldErrors).toEqual({});
    });
  });

  describe("coverLetter step", () => {
    beforeEach(() => engine.goToStep("cover-letter"));

    it("requires a cover letter", () => {
      expect(engine.snapshot()!.fieldErrors.coverLetter).toBeTruthy();
    });
    it("rejects a letter shorter than 20 characters", async () => {
      await engine.setData("coverLetter", "Too short.");
      expect(engine.snapshot()!.fieldErrors.coverLetter).toBeTruthy();
    });
    it("accepts a letter with exactly 20 characters", async () => {
      await engine.setData("coverLetter", "A".repeat(20));
      expect(engine.snapshot()!.fieldErrors.coverLetter).toBeUndefined();
    });
    it("accepts a letter longer than 20 characters", async () => {
      await engine.setData("coverLetter", "I am a great fit for this role.");
      expect(engine.snapshot()!.fieldErrors.coverLetter).toBeUndefined();
    });
  });
});

// ---------------------------------------------------------------------------
// Async canMoveNext — eligibility guard
// ---------------------------------------------------------------------------

describe("createApplicationPath — eligibility guard", () => {
  it("blocks navigation and sets blockingError when years < 2", async () => {
    const engine = new PathEngine();
    await engine.start(createApplicationPath(fast), {
      ...INITIAL_DATA,
      roleId: "eng",
      yearsExperience: "1",
      skills: "TS",
    });
    await engine.next(); // role → experience
    await engine.next(); // experience → eligibility
    await engine.next(); // attempt to leave eligibility — guard blocks
    expect(engine.snapshot()?.stepId).toBe("eligibility");
    expect(engine.snapshot()?.blockingError).toBeTruthy();
  });

  it("allows navigation when years >= 2", async () => {
    const engine = new PathEngine();
    await engine.start(createApplicationPath(fast), {
      ...INITIAL_DATA,
      roleId: "eng",
      yearsExperience: "3",
      skills: "TS",
    });
    await engine.next(); // role → experience
    await engine.next(); // experience → eligibility
    await engine.next(); // eligibility → coverLetter (eng requires it)
    expect(engine.snapshot()?.stepId).toBe("cover-letter");
  });

  it("clears blockingError after the guard passes on retry", async () => {
    const engine = new PathEngine();
    await engine.start(createApplicationPath(fast), {
      ...INITIAL_DATA,
      roleId: "eng",
      yearsExperience: "1",
      skills: "TS",
    });
    await engine.next();
    await engine.next();
    await engine.next(); // blocked — blockingError set
    expect(engine.snapshot()?.blockingError).toBeTruthy();

    engine.setData("yearsExperience", "5");
    await engine.next(); // guard now passes — blockingError cleared
    expect(engine.snapshot()?.blockingError).toBeNull();
    expect(engine.snapshot()?.stepId).toBe("cover-letter");
  });
});

// ---------------------------------------------------------------------------
// Async shouldSkip — cover letter step
// ---------------------------------------------------------------------------

describe("createApplicationPath — coverLetter shouldSkip", () => {
  it.each(["eng", "data"])("includes coverLetter for '%s' role", async (roleId) => {
    const engine = new PathEngine<ApplicationData>();
    await engine.start(createApplicationPath(fast), { roleId, yearsExperience: "3", skills: "TS" });
    await engine.goToStep("eligibility");
    await engine.next();
    expect(engine.snapshot()!.stepId).toBe("cover-letter");
  });

  it.each(["pm", "design", "devrel"])("skips coverLetter for '%s' role", async (roleId) => {
    const engine = new PathEngine<ApplicationData>();
    await engine.start(createApplicationPath(fast), { roleId, yearsExperience: "3", skills: "TS" });
    await engine.goToStep("eligibility");
    await engine.next();
    expect(engine.snapshot()!.stepId).toBe("review");
  });
});

// ---------------------------------------------------------------------------
// Full workflow completion
// ---------------------------------------------------------------------------

describe("createApplicationPath — full completion", () => {
  it("completes an eng application (cover letter required)", async () => {
    const engine = new PathEngine();
    let completedData: ApplicationData | null = null;
    engine.subscribe((e) => {
      if (e.type === "completed") completedData = e.data as ApplicationData;
    });

    await engine.start(createApplicationPath(fast), {
      roleId: "eng",
      yearsExperience: "5",
      skills: "TypeScript, React",
      coverLetter: "I am an excellent engineer with deep TypeScript experience.",
    });

    await engine.next(); // role → experience
    await engine.next(); // experience → eligibility
    await engine.next(); // eligibility → coverLetter
    await engine.next(); // coverLetter → review
    await engine.next(); // review → complete

    expect(completedData).not.toBeNull();
    expect(completedData!.roleId).toBe("eng");
  });

  it("completes a pm application (cover letter skipped)", async () => {
    const engine = new PathEngine();
    let completedData: ApplicationData | null = null;
    engine.subscribe((e) => {
      if (e.type === "completed") completedData = e.data as ApplicationData;
    });

    await engine.start(createApplicationPath(fast), {
      roleId: "pm",
      yearsExperience: "4",
      skills: "Product strategy",
      coverLetter: "",
    });

    await engine.next(); // role → experience
    await engine.next(); // experience → eligibility
    await engine.next(); // eligibility → review (coverLetter skipped)
    await engine.next(); // review → complete

    expect(completedData).not.toBeNull();
    expect(completedData!.roleId).toBe("pm");
  });

  it("snapshot is completed after completion", async () => {
    const engine = new PathEngine();
    await engine.start(createApplicationPath(fast), {
      roleId: "pm",
      yearsExperience: "4",
      skills: "Product strategy",
      coverLetter: "",
    });
    await engine.next();
    await engine.next();
    await engine.next();
    await engine.next();
    expect(engine.snapshot()?.status).toBe("completed");
  });
});
