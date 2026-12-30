---
"@daltonr/pathwrite-react": minor
"@daltonr/pathwrite-react-native": minor
"@daltonr/pathwrite-solid": minor
"@daltonr/pathwrite-svelte": minor
"@daltonr/pathwrite-vue": minor
---

**The framework versions each package accepts now match the ones it is known to work on.** They had no upper limit, so npm would have installed Pathwrite beside a major version that did not exist yet, and some lower limits were wrong.

| Package | Before | Now |
|---|---|---|
| React | 18 and later | 18 and 19 |
| React Native | 0.72 and later | 0.76 and later, with React 18 or 19 |
| Vue | 3.3 and later | 3.3 and later 3.x |
| Svelte | 5.0 and later | 5.26 and later 5.x |
| Solid | 1.8 and later 1.x | 1.9.8 and later 1.x |

The Solid package never worked on versions before 1.9.8: it calls a function that they do not have.
