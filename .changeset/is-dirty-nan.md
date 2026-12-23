---
"@daltonr/pathwrite-core": patch
---

**`snapshot.isDirty` is no longer always true once a field holds `NaN`,** as an empty number input often does.
