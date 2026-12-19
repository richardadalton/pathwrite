import { expectTypeOf, test } from "vitest";
import { errorPhaseMessage, type PendingPhase } from "../src/index";

test("errorPhaseMessage takes a PendingPhase, not any string", () => {
  expectTypeOf(errorPhaseMessage).parameter(0).toEqualTypeOf<PendingPhase>();
  expectTypeOf(errorPhaseMessage("entering")).toEqualTypeOf<string>();
  // @ts-expect-error — a phase the engine can never report
  errorPhaseMessage("loading");
  // @ts-expect-error — statuses are not phases
  errorPhaseMessage("idle" as "idle" | "error");
});
