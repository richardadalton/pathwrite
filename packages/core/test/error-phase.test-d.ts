import { expectTypeOf, test } from "vitest";
import { errorPhaseMessage, type PendingPhase, type StateChangeCause } from "../src/index";

test("errorPhaseMessage takes a PendingPhase, not any string", () => {
  expectTypeOf(errorPhaseMessage).parameter(0).toEqualTypeOf<PendingPhase>();
  expectTypeOf(errorPhaseMessage("entering")).toEqualTypeOf<string>();
  // @ts-expect-error — a phase the engine can never report
  errorPhaseMessage("loading");
  // @ts-expect-error — statuses are not phases
  errorPhaseMessage("idle" as "idle" | "error");
});

test('StateChangeCause has no "retry": a retried navigation carries its own action\'s cause', () => {
  // `snapshot.error.retryCount` says a retry is under way; the cause says what
  // the user did. A cause of "retry" told observers nothing they could act on,
  // and an onNext persistence strategy missed the step it moved to (N5).
  // @ts-expect-error — not a cause any more
  const cause: StateChangeCause = "retry";
  void cause;
});

test("PathSnapshot has no canMoveNext: next() is the check, and fieldErrors the hint", () => {
  // A boolean on the snapshot invited disabling Next, which hides why the
  // user cannot move on; and filling it ran the guard on every snapshot (N3).
  type Snap = import("../src/index").PathSnapshot;
  // @ts-expect-error — removed in 0.17.0
  const value: Snap["canMoveNext"] = true;
  void value;
});
