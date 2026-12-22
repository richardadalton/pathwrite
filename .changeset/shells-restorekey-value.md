---
"@daltonr/pathwrite-core": minor
"@daltonr/pathwrite-react": minor
"@daltonr/pathwrite-react-native": minor
"@daltonr/pathwrite-vue": minor
"@daltonr/pathwrite-solid": minor
"@daltonr/pathwrite-svelte": minor
"@daltonr/pathwrite-angular": minor
---

**Breaking: a nested shell with `restoreKey` stores only `{ data, serializedState }`.** The value under `data[restoreKey]` used to be the whole inner snapshot plus `serializedState`, which stored the inner data twice along with every derived field. It is now the inner path's data and the inner engine's `exportState()`, typed `RestoreKeyValue<TData>` (exported from core and every adapter). Read inner values from `data[restoreKey].data`, as before; anything that read another snapshot field there (`stepId`, `fieldErrors`, ...) no longer finds it.

The shells no longer restore a value written by 0.12, which held no `serializedState`: that restore started the inner path and jumped to the stored step, replaying its hooks and losing its attempted and visited state. Such a value, like one whose state no longer fits the path definition, now starts the inner path afresh from `initialData`.

The nested demos' completion screens read the stored value as if it were the inner data, so the laptop and permissions they showed were always empty; they now read `details.data`.
