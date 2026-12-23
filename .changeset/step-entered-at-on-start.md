---
"@daltonr/pathwrite-core": patch
---

**`snapshot.stepEnteredAt` is right while a path's first step is being entered.** It was `0` until the first `onEnter` finished, so `Date.now() - snapshot.stepEnteredAt` gave over 50 years.
