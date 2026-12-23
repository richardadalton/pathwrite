---
"@daltonr/pathwrite-vue": patch
"@daltonr/pathwrite-solid": patch
---

**Steps see a changed `services` prop.** `PathShell` read the prop once, so `usePathContext().services` kept the first value for as long as the shell was mounted. It now follows the prop. Read it as `path.services` where you use it: destructuring it takes the value it has at that moment.
