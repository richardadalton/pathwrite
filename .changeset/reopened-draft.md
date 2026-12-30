---
"@daltonr/pathwrite-store": patch
---

**A draft reopened while its last save is under way no longer loses that save.** When one page closed and another opened the same draft in the same moment, as React does when a component is remounted, `restoreOrStart()` could read the record from before the closing page's `flush()`, and the new page then saved over it. `restoreOrStart()` now waits for saves to the same store and key that have not landed, and `flush()` writes to a synchronous store such as `localStorage` before it returns.
