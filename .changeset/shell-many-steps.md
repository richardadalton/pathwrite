---
"@daltonr/pathwrite-react": minor
"@daltonr/pathwrite-vue": minor
"@daltonr/pathwrite-angular": minor
"@daltonr/pathwrite-svelte": minor
"@daltonr/pathwrite-solid": minor
---

**The web shells' step indicator fits its card, however many steps there are.** Labels never wrapped, so a path of eight or more steps, or of about four on a phone, ran out of the shell and off the screen. Labels now wrap, and steps that do not fit start another row. With eight steps or more, or four or more on a screen up to 480px wide, the indicator is one row of dots with the name of the current step under it. The other names are still read by screen readers.

The change is in the stylesheet only (`dist/index.css`). `.pw-shell__steps` is now a grid rather than a flex row, so check any CSS of your own that relied on that.
