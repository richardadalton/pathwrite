---
"@daltonr/pathwrite-core": minor
"@daltonr/pathwrite-store": minor
"@daltonr/pathwrite-react": minor
"@daltonr/pathwrite-vue": minor
"@daltonr/pathwrite-solid": minor
"@daltonr/pathwrite-svelte": minor
"@daltonr/pathwrite-angular": minor
"@daltonr/pathwrite-react-native": minor
---

**A path can list the sub-paths it opens, in the new `subPaths` option.** Saved state holds only the name of an open sub-path, so its definition has to be found again when the path is reopened.

```ts
const detailsPath = { id: "details", subPaths: [addProductPath], steps: [ /* ... */ ] };
```

- `restoreOrStart()` and `PathEngine.fromState()` find listed sub-paths at any depth, so `pathDefinitions` is no longer needed for them. It still works.
- **An open sub-path that cannot be found no longer costs the whole draft.** `restoreOrStart()` used to delete the record and start fresh. Now the user goes back to the step that opened the sub-path, and loses only what was entered in it. This also covers a sub-path that a release renamed or removed. **Behaviour change:** `onRestoreError` is not called for this; there is a console warning.
- `restoreOrStart()` and shells with `restoreKey` warn in the console when a sub-path is opened that could not be reopened later.

**A nested `PathShell` with `restoreKey` no longer loses everything because of a sub-path.** If the user moved the outer path on while a sub-path was open in the nested shell, or straight after finishing one, the nested shell was empty when they came back.

- An open sub-path is now reopened as it was left, if it is listed in `subPaths`. If not, the user goes back to the step that opened it, with the rest of the nested form intact.
- **Behaviour change:** while a sub-path is open, `data[restoreKey].data` stays the nested path's own data. Before, it was the sub-path's.
