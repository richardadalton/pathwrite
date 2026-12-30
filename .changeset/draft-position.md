---
"@daltonr/pathwrite-core": minor
"@daltonr/pathwrite-store": minor
---

**A saved draft opens on the right step after the workflow has changed.** A draft recorded its position as a number, so adding or removing an earlier step opened it on a different step, and could take the user past one they had not finished. It now records the step's `id`. If that step has been removed, the user goes back to the nearest one before it that they had visited, with their answers kept. If the removed step had a sub-path open, the sub-path is closed with a console warning.

**Breaking change:** in `SerializedPathState`, `currentStepId` and `earlierStepIds` replace `currentStepIndex`, and `version` is `2`. Drafts saved by earlier versions are not restored: `restoreOrStart()` reports them through `onRestoreError`, deletes them and starts fresh.
