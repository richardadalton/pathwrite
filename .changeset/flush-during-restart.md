---
"@daltonr/pathwrite-store": patch
---

**`flush()` during a restart no longer saves the finished path as resumable.** While a restarted path waited for an async `shouldSkip` on its first step, `flush()` could write back the path that had just been completed. A user who closed the tab then could come back to its last step and submit it a second time.
