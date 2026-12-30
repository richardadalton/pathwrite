---
"@daltonr/pathwrite-react-native": patch
---

**On iOS, `PathShell` now tells VoiceOver users why Next was refused.** The validation summary, a guard's reason and warnings were only shown. They are now announced when they appear, and the errors again each time Next is refused. Messages already on screen are not repeated while the user types. Android already announced them.

With `validationDisplay="inline"`, the messages are still yours to announce.
