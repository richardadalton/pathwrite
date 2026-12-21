---
"@daltonr/pathwrite-store": patch
---

**`flush()` writes again after a failed save.** A save that failed (a 503, a dropped connection) was counted as saved, so the next `flush()` (the one an app runs on `beforeunload`) wrote nothing. The store stayed a step behind the engine, and the user lost that step on reload. A failed save now leaves its state marked unsaved, so the next `flush()` or strategy event writes it.
