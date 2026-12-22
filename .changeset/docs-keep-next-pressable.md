---
"@daltonr/pathwrite-angular": patch
"@daltonr/pathwrite-svelte": patch
---

The documentation no longer teaches disabling Next until a step is valid, which hides why the user cannot move on: field errors appear once Next is attempted, and a guard's reason reaches `blockingError` only when `next()` runs. Every example now disables Next only while a navigation is pending, the way the shells do; the navigation guide's "Keep Next pressable" section explains why, and how to build "disabled until valid" on `fieldErrors` instead. The Angular and Svelte JSDoc examples are corrected the same way.
