---
"@daltonr/pathwrite-core": minor
---

**Answers cached by `defineServices` can expire.** Set `maxAgeMs` on a method to limit how long an answer is used, in memory and in `storage`. `services.clear(method, ...args)` forgets one answer at once. Before, an answer in `storage` was used for ever.

`clear` is now a reserved name, like `prefetch`. Answers are stored in a new format, so those stored by an earlier version are asked for again.
