import { describe, expect, it, vi } from "vitest";
import { PathEngine, type PathDefinition, type PathEvent } from "../src/index";

/** On the last step of a two-step path that completes with `onComplete`. */
async function onLastStep(onComplete: PathDefinition["onComplete"], extra: Partial<PathDefinition> = {}) {
  const engine = new PathEngine();
  const events: PathEvent[] = [];
  engine.subscribe((e) => events.push(e));
  await engine.start({ id: "claim", steps: [{ id: "policy" }, { id: "review" }], onComplete, ...extra }, {});
  await engine.next();
  return { engine, completed: () => events.filter((e) => e.type === "completed").length };
}

const refusal = { allowed: false, reason: "Policy 1234 has expired." };

describe("a submission that onComplete refuses", () => {
  it.each(["stayOnFinal", "reset", "dismiss"] as const)(
    "keeps the user on the last step with the reason, and is not an error (%s)",
    async (completionBehaviour) => {
      const { engine, completed } = await onLastStep(async () => refusal, { completionBehaviour });
      await engine.next();
      expect(engine.snapshot()).toMatchObject({
        stepId: "review",
        status: "idle",
        error: null,
        pending: null,
        blockingError: "Policy 1234 has expired.",
        hasAttemptedNext: true,
      });
      expect(completed()).toBe(0);
    }
  );

  it("lets the user go back, correct it and submit again", async () => {
    const submit = vi.fn((data: Record<string, unknown>) => (data.policy === "5678" ? undefined : refusal));
    const { engine, completed } = await onLastStep(submit);
    await engine.next();
    await engine.previous();
    expect(engine.snapshot()).toMatchObject({ stepId: "policy", blockingError: null });
    await engine.setData("policy", "5678");
    await engine.next();
    await engine.next();
    expect(submit).toHaveBeenCalledTimes(2);
    expect(engine.snapshot()).toMatchObject({ status: "completed", blockingError: null });
    expect(completed()).toBe(1);
  });

  it("keeps what was typed while it was being submitted", async () => {
    let answer!: (r: typeof refusal) => void;
    const { engine } = await onLastStep(() => new Promise((resolve) => (answer = resolve)));
    const submitting = engine.next();
    await vi.waitFor(() => expect(answer).toBeDefined());
    await engine.setData("note", "typed meanwhile");
    answer(refusal);
    await submitting;
    expect(engine.snapshot()?.data).toEqual({ note: "typed meanwhile" });
  });

  it("may be refused on a retry, which clears the error", async () => {
    let attempt = 0;
    const { engine } = await onLastStep(async () => {
      if (attempt++ === 0) throw new Error("offline");
      return refusal;
    });
    await engine.next();
    expect(engine.snapshot()).toMatchObject({ status: "error", blockingError: null });
    await engine.retry();
    expect(engine.snapshot()).toMatchObject({ status: "idle", error: null, blockingError: refusal.reason });
  });

  it.each([
    ["false", false],
    ["no reason", { allowed: false }],
    ["a null reason", { allowed: false, reason: null }],
  ])("needs no reason (%s)", async (_name, result) => {
    const { engine } = await onLastStep(() => result);
    await engine.next();
    expect(engine.snapshot()).toMatchObject({ stepId: "review", status: "idle", blockingError: null });
  });

  // In JavaScript onComplete may return anything, and always could.
  it.each([[undefined], [null], [true], [{ allowed: true, reason: "x" }], [0], [""], [{ ok: false }], [[]]])(
    "is not what %j means",
    async (result) => {
      const { engine, completed } = await onLastStep((() => result) as never);
      await engine.next();
      expect(engine.snapshot()?.status).toBe("completed");
      expect(completed()).toBe(1);
    }
  );
});
