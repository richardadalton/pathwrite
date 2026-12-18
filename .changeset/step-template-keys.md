---
"@daltonr/pathwrite-react": minor
"@daltonr/pathwrite-react-native": minor
"@daltonr/pathwrite-vue": minor
"@daltonr/pathwrite-svelte": minor
"@daltonr/pathwrite-solid": minor
"@daltonr/pathwrite-angular": minor
---

**Breaking: step templates are keyed `pathId:stepId`** in every `PathShell`. Fixes [#1](https://github.com/richardadalton/pathwrite/issues/1): a parent path and a sub-path that shared a step id rendered the same template, silently.

Every adapter now looks up the active step's template with exactly one key, `` `${pathId}:${formId ?? stepId}` ``. There are no fallbacks.

```tsx
// path.id === "claim", subPath.id === "add-receipt"
steps={{
  "claim:details":       <ClaimantForm />,
  "claim:receipts":      <ReceiptsList />,
  "add-receipt:details": <ReceiptDetails />,
}}
```

Vue slots are named the same way (`<template #claim:details>`), as are Angular templates (`<ng-template pwStep="claim:details">`).

To migrate:

- **Prefix every key with its path's id.** This includes the keys for sub-path steps, which go in the same map as the parent's.
- **For a `StepChoice`, use the selected inner step's id.** A template registered under the choice's own id is no longer used. To share one template between the inner steps, branch on `snapshot.formId` inside it.
- **Svelte:** the camelCase fallback for hyphenated ids is gone, and so is the exported `stepIdToCamelCase`. Quote the key instead: `"signup:cover-letter"`.
- **Angular:** `PathStepDirective`'s input property is now `key` rather than `stepId`. Templates still set it with `pwStep="…"`.
