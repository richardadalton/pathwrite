---
"@daltonr/pathwrite-core": minor
---

**Breaking: `PathSnapshot.canMoveNext` is removed.** `next()` is the check: on a blocked step it does not navigate, marks the step attempted, and puts a guard's reason in `blockingError`. The field invited disabling Next, which hides why the user cannot move on, and reported `true` for every async guard. Filling it also ran each step's synchronous `canMoveNext` guard on every snapshot, so on every keystroke, and before `onEnter` on first entry; a guard now runs only when the user navigates.

To migrate: a hint should read `fieldErrors` (or `blockingError` after an attempt); a test that walked a path "until `canMoveNext` is false" should call `next()` and check whether the step changed. `fieldErrors` still blocks `next()` when a step has no explicit guard. `snapshot.canMovePrevious` is unchanged.
