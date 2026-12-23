---
"@daltonr/pathwrite-core": minor
---

**A `fieldErrors` that throws no longer lets the user past the step.** On a step with no `canMoveNext`, `next()` and a forward `goToStepChecked()` now fail as they do when `canMoveNext` throws: the user stays on the step, `snapshot.status` is `"error"`, and `retry()` checks again. Before, the crash was read as "no errors" and the user moved on, with only a console warning.

**Behaviour change:** an async `fieldErrors`, which was never supported, now fails Next in the same way instead of being ignored. Make it synchronous, or move the check to `canMoveNext`, which can be async. Snapshots are unchanged: they still report `{}` and warn. The warning about a `fieldWarnings` that throws or is async now names it, instead of blaming `fieldErrors`.
