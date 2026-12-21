---
"@daltonr/pathwrite-react": patch
"@daltonr/pathwrite-react-native": patch
"@daltonr/pathwrite-vue": patch
"@daltonr/pathwrite-solid": patch
"@daltonr/pathwrite-svelte": patch
"@daltonr/pathwrite-angular": patch
---

Every adapter now updates its snapshot on every engine event, not only on `stateChanged`, `resumed`, `completed` and `cancelled`. An event that carries a snapshot is used as is; for any other event (today, `suspended`) the adapter re-reads `engine.snapshot()`. An adapter can no longer stay stale because the engine changed state on an event it didn't listen for, which is how the error panel stayed up after `suspend()` before the core fix in this release. One visible effect: Angular's `state$` (and each adapter's snapshot) now also updates after a `suspended` event.
