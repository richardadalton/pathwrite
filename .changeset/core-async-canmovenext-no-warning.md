---
"@daltonr/pathwrite-core": patch
"@daltonr/pathwrite-angular": patch
"@daltonr/pathwrite-svelte": patch
---

**An async `canMoveNext` no longer triggers the "Async guard detected" warning.** It is supported use (an eligibility check over an API): `next()` awaits it, and `snapshot.canMoveNext` reports `true` for it. The warning stays for an async `canMovePrevious`, which the shells' Back button is disabled on, and now names that guard.

The documentation no longer teaches disabling Next on `snapshot.canMoveNext`, which hides why the user cannot move on: field errors appear once Next is attempted, and a guard's reason reaches `blockingError` only when `next()` runs. Every example now disables Next only while a navigation is pending, the way the shells do; the navigation guide explains why, and how to build "disabled until valid" on `fieldErrors` instead. The Angular and Svelte JSDoc examples are corrected the same way.
