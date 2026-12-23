---
"@daltonr/pathwrite-core": patch
"@daltonr/pathwrite-store": patch
---

**A `StepChoice` whose `select` fails during a restore no longer costs the user their saved progress.** `PathEngine.fromState()` used to throw, for example because `select` read something that had not loaded yet, and `restoreOrStart()` then deleted the record and started fresh. The path is now restored, and the choice is tried again when it is next needed.

If `select` still fails when the user presses Next, on a forward `goToStepChecked()`, or when a sub-path returns to that step, they stay on the step with `status: "error"`, and `retry()` tries again.
