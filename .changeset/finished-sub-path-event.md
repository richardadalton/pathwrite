---
"@daltonr/pathwrite-core": minor
"@daltonr/pathwrite-store": minor
---

**A finished sub-path is now announced with `stateChanged`, followed by `resumed`.** It used to send `resumed` alone, so a listener that followed only `stateChanged` was left showing the sub-path, with a navigation still in progress. Now, while a path is active, every change arrives as a `stateChanged`.

- The `cause` is what finished the sub-path, usually `"next"`. `"complete"` still means the whole path.
- `resumed` is unchanged. Keep using it to find out which sub-path finished.

**Behaviour change:** a listener that does the same work for `stateChanged` and `resumed` now does it twice when a sub-path finishes. Handle `stateChanged` alone. `matchesStrategy()` no longer matches `resumed` for `"onEveryChange"` and `"onNext"`; it matches the new `stateChanged` instead, so a finished sub-path is still saved once.

One small difference in saving: with `"onNext"`, opening a sub-path whose steps are all skipped no longer saves, because the user has not moved. What its `onSubPathComplete` returned is saved with the next move.
