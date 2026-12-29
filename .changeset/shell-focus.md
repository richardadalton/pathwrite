---
"@daltonr/pathwrite-core": minor
"@daltonr/pathwrite-react": minor
"@daltonr/pathwrite-vue": minor
"@daltonr/pathwrite-solid": minor
"@daltonr/pathwrite-svelte": minor
"@daltonr/pathwrite-angular": minor
---

**The web shells no longer lose keyboard focus.** The footer's buttons are disabled during every navigation, and a browser takes focus from a disabled button. So after each press of Next, Previous or Try again, focus was nowhere: the next Tab often left the shell, and a screen reader said nothing about the new step.

- After a move, focus goes to the new step's container, which is labelled with the step's title. The next Tab reaches its first field.
- After a refusal, focus goes back to the button that was pressed. After a failure, it goes to "Try again".
- A step that focuses a field of its own as it mounts still does. Focus elsewhere on the page is not taken, and nothing moves when the shell first appears.

**Markup change:** a step's `.pw-shell__body` now has `role="group"`, and an `aria-label` if the step has a title. If you do not use the supplied stylesheet, add `.pw-shell__body:focus { outline: none; }`.

For a shell of your own on the web, core exports `createFocusKeeper()`.
