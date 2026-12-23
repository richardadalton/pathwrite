---
"@daltonr/pathwrite-react": patch
---

**Two `<FieldError>`s for one field no longer upset the summary.** Removing one of them put the field back in the shell's validation summary while the other was still showing its message.
