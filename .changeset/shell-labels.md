---
"@daltonr/pathwrite-core": minor
"@daltonr/pathwrite-react": minor
"@daltonr/pathwrite-vue": minor
"@daltonr/pathwrite-solid": minor
"@daltonr/pathwrite-svelte": minor
"@daltonr/pathwrite-angular": minor
"@daltonr/pathwrite-react-native": minor
---

**Every text a shell writes itself can now be changed, through one `labels` prop.** Before, only the buttons could be renamed. The empty state, the completion and error panels, the names in the validation summary and what React Native reads out were always in English.

```tsx
<PathShell path={path} steps={steps} labels={{ next: "Weiter", retry: "Erneut versuchen" }} />
```

Texts you leave out stay in English. The type is `ShellLabels`, exported by every adapter. Core exports `shellLabels()`, which fills in the defaults, for a shell of your own.

**Breaking:** `labels` replaces the seven separate props. `backLabel`, `nextLabel`, `completeLabel`, `loadingLabel`, `cancelLabel`, `keepLabel` and `discardLabel` are now `labels.back`, `labels.next`, `labels.complete`, `labels.loading`, `labels.cancel`, `labels.keep` and `labels.discard`.
