---
"@daltonr/pathwrite-react": patch
"@daltonr/pathwrite-react-native": patch
---

**A change that a step makes as it mounts is now shown.** A step that called `setData()` in a mount effect, over an engine that was already running (an `engine` prop, or a nested shell restored through `restoreKey`), changed the engine but kept showing the old value until something else happened.
