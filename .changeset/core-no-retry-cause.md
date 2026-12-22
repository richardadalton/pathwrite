---
"@daltonr/pathwrite-core": minor
---

**`"retry"` is no longer a `StateChangeCause`.** A navigation re-run with `retry()` now carries the cause of the action that failed (`"next"`, `"previous"`, `"cancel"`, …) on every event it emits, not only on its commit. Nothing in Pathwrite read `"retry"`, and it once made the `onNext` persistence strategy miss the step a retried Next moved to. `snapshot.error.retryCount` still says how many times a navigation has been retried.

If an observer checked `event.cause === "retry"`, check `event.snapshot.error?.retryCount` (or remember the last cause) instead; TypeScript reports the comparison as an error.
