---
"@daltonr/pathwrite-core": minor
"@daltonr/pathwrite-react": minor
"@daltonr/pathwrite-vue": minor
"@daltonr/pathwrite-svelte": minor
"@daltonr/pathwrite-solid": minor
"@daltonr/pathwrite-angular": minor
"@daltonr/pathwrite-react-native": minor
---

**A path can ask before it is cancelled.** Give its definition a `confirmCancel` question, such as `"Discard this application?"`, and the `PathShell` Cancel button asks it in place of the footer, with Keep and Discard buttons. A path without one is cancelled at once, as before. Sub-paths have their own question. See [Confirming a cancel](https://github.com/richardadalton/pathwrite/blob/main/docs/developer-guide/02-adapters.md#confirming-a-cancel).

- New `PathShell` props: `confirm` asks through your own dialog instead of the panel; `keepLabel` and `discardLabel` name the panel's buttons.
- A `cancel()` you call yourself, from a step, a custom footer or `usePath()`, still never asks. `confirmThenCancel(engine, confirm)`, exported from core and every adapter, cancels after asking the path's question.
- `snapshot.runId` identifies one run of a path, and a "yes" applies only to the run it was asked about. `snapshot.confirmCancel` is the active path's question.
- React Native: the shell now asks iOS to announce the question, and the error panel, which was silent on iOS before.

**TypeScript:** `runId` is a required field of `PathSnapshot`. Code that builds a snapshot by hand, such as a test, must add one (`runId: 1` will do). Nothing changes at runtime.
