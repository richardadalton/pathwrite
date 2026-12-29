---
"@daltonr/pathwrite-core": minor
"@daltonr/pathwrite-react": patch
"@daltonr/pathwrite-vue": patch
"@daltonr/pathwrite-solid": patch
"@daltonr/pathwrite-svelte": patch
"@daltonr/pathwrite-angular": patch
"@daltonr/pathwrite-react-native": patch
---

**`isLastStep` is about the active path, like `isFirstStep`, `stepIndex` and `stepCount`.** It was always `false` in a sub-path. **Behaviour change:** a footer of your own that says "Submit" on the last step should now check `nestingLevel === 0` too. The shells do.

- `startSubPath()` after a failed navigation clears the error and goes ahead, as every other navigation does. It did nothing.
- `suspend()` does nothing when there is no path. It emitted `suspended` with an empty `pathId`.
