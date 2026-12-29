---
"@daltonr/pathwrite-core": minor
---

**Back no longer cancels the path when every earlier step is skipped.** `previous()` used to cancel a top-level path in that case, without asking the path's `confirmCancel` question, and with it went the saved record. Now the user stays on the current step with their data. That step becomes the first one (`snapshot.isFirstStep`), so the shells stop showing Back. As with any Back, the step's `canMovePrevious` and `onLeave` run first. In a sub-path, Back still returns to the parent.

If you relied on this to close the path, call `cancel()` instead.
