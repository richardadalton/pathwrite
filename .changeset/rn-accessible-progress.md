---
"@daltonr/pathwrite-react-native": patch
---

The React Native `PathShell`'s progress bar and step dots are now announced by screen readers. They carried `accessibilityRole="progressbar"` and labels such as "Step 1 of 3, current", but their `View`s were not `accessible`, and React Native applies those props only to an accessibility element. So VoiceOver read the dots as bare numbers ("1", "2") and never announced the progress bar. Both are now marked `accessible`, in the active path's header and in the root progress shown during a sub-path.
