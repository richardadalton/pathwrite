---
"@daltonr/pathwrite-react": minor
"@daltonr/pathwrite-vue": minor
"@daltonr/pathwrite-solid": minor
"@daltonr/pathwrite-svelte": minor
"@daltonr/pathwrite-angular": minor
---

**The web shells tell screen readers about errors, warnings and progress.** Before, a message that appeared after pressing Next was only visible.

- The validation summary, the blocking error and the error panel are announced as they appear (`role="alert"`).
- Warnings are announced politely, in a `role="status"` region.
- The progress steps are a list, and the current one has `aria-current="step"`.

A custom header, footer or step is unchanged, and an error message you render yourself is still yours to announce, for example with `role="alert"`.

**Markup change:** `.pw-shell__validation` and `.pw-shell__warnings` now each sit inside a `<div>`. Nothing looks different with the supplied stylesheet, but a selector such as `.pw-shell > .pw-shell__validation` no longer matches.
