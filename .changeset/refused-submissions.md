---
"@daltonr/pathwrite-core": minor
"@daltonr/pathwrite-react": minor
"@daltonr/pathwrite-vue": minor
"@daltonr/pathwrite-solid": minor
"@daltonr/pathwrite-svelte": minor
"@daltonr/pathwrite-angular": minor
"@daltonr/pathwrite-react-native": minor
---

**`onComplete` can refuse a submission.** Return `{ allowed: false, reason }`, as from `canMoveNext`, when the server's answer is no. The user stays on the last step, sees the reason, and can go back and correct it. Before, the only way was to throw, which offers "Try again" and no way back. Keep throwing when the submission did not get through.

TypeScript already rejected other return values. In JavaScript, an `onComplete` that returns `false`, or an object with `allowed: false`, now stops the path from completing.

**The error panel no longer offers "Save and come back later".** The button saved nothing, and it was offered even when saving was failing, so a user could close the page and lose their work. The panel now always offers "Try again".

**Behaviour change:** if your app closed its wizard on the `suspended` event from that button, add a button of your own that calls `suspend()`. The CSS class `pw-shell__btn--suspend` is gone. `snapshot.hasPersistence` is unchanged, but says only that saving is set up. To tell the user whether their work is safe, use `persistence()`'s `onSaveSuccess` and `onSaveError`.
