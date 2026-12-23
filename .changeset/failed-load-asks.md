---
"@daltonr/pathwrite-store": minor
---

**A brief outage no longer costs the user their saved progress.** When the store could not be read, `restoreOrStart()` started a new path, which then saved over the record it had failed to load. The new `onLoadFailed` option decides instead, and can ask the user first: return `"retry"` to load again, or `"startFresh"` to start a new path, which loses anything saved earlier under that key.

**Behaviour change:** without `onLoadFailed`, `restoreOrStart()` now rejects when the store could not be read, and leaves whatever is stored alone. Add the option, or catch the error and show a message. `onRestoreError` is no longer called in this case. It is still called for a record that was read but is unusable, which is deleted as before.
