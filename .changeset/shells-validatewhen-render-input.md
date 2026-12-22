---
"@daltonr/pathwrite-react": minor
"@daltonr/pathwrite-react-native": minor
"@daltonr/pathwrite-vue": minor
"@daltonr/pathwrite-solid": minor
"@daltonr/pathwrite-svelte": minor
"@daltonr/pathwrite-angular": minor
---

**Breaking: `validateWhen` no longer calls `validate()` on the engine.** It is now a render input: while it is true, the shell's summary and its steps show errors, and the context carries a new `showErrors` value (React and React Native `usePathContext().showErrors`, Vue `.showErrors.value`, Solid `.showErrors()`, Svelte `ctx.showErrors`, Angular `usePathContext().showErrors()` / `PathFacade.showErrors`). It is true once the user has attempted Next, after `validate()`, or while `validateWhen` is true. React's `useField` and `FieldError` read it.

Because nothing has to reach the engine at the right moment, `validateWhen` now works with an `engine` prop started after the shell mounts, which it silently did not before, and the re-apply after `start()` that each shell needed is gone. It also follows the prop: errors hide again when it goes false, where `validate()` was sticky.

To migrate: a step component that gated errors on `snapshot.hasAttemptedNext || snapshot.hasValidated` to honour `validateWhen` should read `showErrors` from the context instead. `validate()` and `snapshot.hasValidated` are unchanged for apps that call `validate()` themselves. A custom Svelte shell that calls `setPathContext()` must now provide `showErrors`.
