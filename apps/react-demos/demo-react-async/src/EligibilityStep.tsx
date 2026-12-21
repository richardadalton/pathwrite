import { usePathContext } from "@daltonr/pathwrite-react";
import type { ApplicationData } from "@daltonr/pathwrite-demo-workflow-job-application";

export function EligibilityStep() {
  const { snapshot } = usePathContext<ApplicationData>();
  const snap = snapshot!;

  // pending?.phase === "validating" means canMoveNext is currently running.
  const guardRunning = snap.pending?.phase === "validating";
  // blockingError is set when canMoveNext returns { allowed: false, reason }.
  // We render it here because the shell uses validationDisplay="inline".
  const blockingError = snap.hasAttemptedNext ? snap.blockingError : null;

  return (
    <div className="form-body">
      <p className="step-intro">
        Clicking <strong>Next</strong> runs an async eligibility check against our API. The check takes ~900ms
        — watch the spinner on the button.
      </p>

      <div className="eligibility-summary">
        <div className="summary-row">
          <span className="summary-key">Role</span>
          <span>{snap.data.roleId || "—"}</span>
        </div>
        <div className="summary-row">
          <span className="summary-key">Experience</span>
          <span>{snap.data.yearsExperience ? `${snap.data.yearsExperience} years` : "—"}</span>
        </div>
        <div className="summary-row">
          <span className="summary-key">Skills</span>
          <span>{(snap.data.skills as string) || "—"}</span>
        </div>
      </div>

      {blockingError && (
        <p className="field-error" style={{ marginTop: 12 }}>
          {blockingError}
        </p>
      )}

      {!guardRunning && (
        <p className="hint">
          <strong>What's happening:</strong> <code>canMoveNext</code> is async — it calls{" "}
          <code>services.checkEligibility()</code> and the engine awaits the result before deciding whether to
          advance. While it runs, <code>snapshot.pending?.phase === "validating"</code>, and the shell shows a
          CSS spinner on the Next button. If blocked, the guard returns{" "}
          <code>{"{ allowed: false, reason }"}</code> and the shell renders{" "}
          <code>snapshot.blockingError</code> automatically.
        </p>
      )}
    </div>
  );
}
