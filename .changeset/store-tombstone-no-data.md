---
"@daltonr/pathwrite-store": patch
---

**The record written after a failed completion delete no longer keeps the user's data.** When a path completes, the observer deletes its saved record so the user's data does not stay in storage. If that delete failed, the record written in its place (marked `completed`, so `restoreOrStart` starts fresh) carried the path's full final data, which is what the delete was there to remove. It now carries empty `data` and an empty `pathStack`; `restoreOrStart` never read them.
