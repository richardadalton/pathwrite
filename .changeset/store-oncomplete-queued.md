---
"@daltonr/pathwrite-store": patch
---

**A finished path is no longer resumed, and submitted twice, under the `onComplete` strategy.** The audit record written on completion bypassed the queue that orders every other store operation. A `flush()` still in flight when the path completed (from a `visibilitychange` handler or an unmount) landed after the audit record and overwrote it with the final step as `idle`, so the next session resumed there and pressing Next ran `onComplete` a second time. The audit record now waits its turn behind earlier writes, and `flush()` after completion writes nothing.
