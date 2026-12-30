---
"@daltonr/pathwrite-react": patch
"@daltonr/pathwrite-vue": patch
"@daltonr/pathwrite-svelte": patch
"@daltonr/pathwrite-solid": patch
"@daltonr/pathwrite-angular": patch
"@daltonr/pathwrite-react-native": patch
---

**A custom header replaces the whole progress area, as documented.** The shell still added its own root progress bar while a sub-path was open, and React, Vue, Svelte and React Native showed the default header above the completion panel.

**Behaviour change:** with a custom header, `progressLayout` no longer adds a root bar; use `snapshot.rootProgress` to draw one. In those four, the custom header is now also called with the finished snapshot. Return nothing when `snapshot.status` is `"completed"` to leave it out.
