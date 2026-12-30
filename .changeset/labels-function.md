---
"@daltonr/pathwrite-core": minor
"@daltonr/pathwrite-react": minor
"@daltonr/pathwrite-vue": minor
"@daltonr/pathwrite-svelte": minor
"@daltonr/pathwrite-solid": minor
"@daltonr/pathwrite-angular": minor
"@daltonr/pathwrite-react-native": minor
---

**A shell's `labels` can follow the open path.** Pass a function of the snapshot to use other texts in a sub-path or on one step, such as "Save" on a sub-path's last button:

```tsx
labels={(snapshot) => (snapshot && snapshot.nestingLevel > 0 ? { next: "Save", cancel: "Close" } : {})}
```

The adapters also export the types `StepChoice`, `StepSummary` and the new `ShellLabelsProp`.
