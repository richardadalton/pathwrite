---
"@daltonr/pathwrite-store": patch
---

**A save requested before a path completed no longer runs after it.** With `completionBehaviour: "reset"`, a save still waiting in the queue when the path completed sat ahead of the completion delete, and the new session's save request was merged into it. It wrote the new session, then the delete wiped it, and nothing saved the new session again. With the path finished it also wrote the finished path once more after `completed`. A save now runs only if no completion happened since it was requested; later requests queue behind the delete.
