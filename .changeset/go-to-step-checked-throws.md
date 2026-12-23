---
"@daltonr/pathwrite-core": minor
---

**`goToStepChecked()` now throws when the step id does not exist, as `goToStep()` does.** Before, it returned a rejected promise.

**Behaviour change:** `await` inside `try` / `catch` works as before. If you handled this with `.catch()` on the returned promise, use `try` / `catch`, or check the id first.
