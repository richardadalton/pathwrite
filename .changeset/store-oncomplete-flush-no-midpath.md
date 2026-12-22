---
"@daltonr/pathwrite-store": minor
---

**Under the `onComplete` strategy, `flush()` no longer saves mid-path state.** The strategy keeps an audit record of the finished path, "not to enable resumption", but `flush()` saved the current step as a resumable record under every strategy. If the audit write then failed (a 503, a dropped connection), that record stayed, the next session resumed the finished path, and pressing Next ran `onComplete` a second time. `flush()` under `onComplete` now only waits for queued writes; a failed audit write leaves nothing to resume, and is still reported through `onSaveError`.

If you relied on `onComplete` plus `flush()` to let users resume a half-finished path, use `onNext` (or `onEveryChange`), which saves mid-path and deletes the record on completion.
