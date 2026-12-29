---
"@daltonr/pathwrite-core": patch
---

**A nested `PathShell` with `restoreKey` no longer makes the outer path look edited.** The outer `snapshot.isDirty` was `true` as soon as the nested shell appeared, so an app that warns about unsaved changes warned about nothing. It is now `true` only when the nested data has changed, or while a sub-path is open in the nested shell. Moving between tabs does not count.

`resetStep()` on the outer step now puts back the state the nested shell started with, where it used to remove it.

Also fixed: what a user typed while a path's *first* step was still loading was treated as an edit of that step. It now counts as part of what the step was entered with, as it already did for every other step.
