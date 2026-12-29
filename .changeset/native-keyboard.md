---
"@daltonr/pathwrite-react-native": patch
---

`PathShell` keeps its buttons above the iOS keyboard when something sits above the shell, such as a title bar. It measures where it is on the screen, so `keyboardVerticalOffset` is rarely needed; before, leaving it out hid the footer behind the keyboard by the height of whatever was above. A shell inside a step of another now leaves the keyboard to the outer one, unless `keyboardVerticalOffset` is set.
