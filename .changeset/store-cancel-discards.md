---
"@daltonr/pathwrite-store": minor
---

**A top-level `cancel()` now deletes the saved record by default.** The observer ignored `cancelled`, so the next session resumed the path the user had cancelled, with everything they had entered, and that data stayed in storage. The new `cancelBehaviour` option controls it: `"discard"` (the default) deletes the record through the queue, so a save on the wire lands first and a path started straight afterwards is saved behind the delete; `"keep"` is the old behaviour. Cancelling a sub-path deletes nothing, and under `"onComplete"` a cancel leaves an earlier audit record in place.

If your Cancel means "close for now" and users should resume where they left off, pass `cancelBehaviour: "keep"`.
