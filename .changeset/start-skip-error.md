---
"@daltonr/pathwrite-core": patch
---

**A `shouldSkip` that fails while a path is starting is now reported like any other failure.** The step it belongs to is shown with `status: "error"` and `snapshot.error`, so `PathShell` shows its error panel, and `retry()` looks for the first step again. Before, that step was shown as if nothing had gone wrong, its `onEnter` never ran and `retry()` did nothing.

**Behaviour change:** in this case the promise from `start()` or `restart()` now resolves instead of rejecting, as it already did when the first step's `onEnter` failed. If you caught that rejection, check `snapshot.error` instead. `restoreOrStart()` likewise resolves with an engine in the error state.
