---
"@daltonr/pathwrite-core": patch
---

What happens when calls overlap is now specified ([core API, "Overlapping calls"](https://github.com/richardadalton/pathwrite/blob/main/docs/reference/core-api.md#overlapping-calls)) and held by generated tests. The rules themselves are unchanged: a navigation made while another is in flight is dropped, `start()` and `restart()` supersede it, and `setData()` applies at once. These cases broke them, and are fixed:

- A navigation abandoned by `start()` or `restart()` could still run a hook, such as the `onEnter` of the step it was heading for.
- `start()` called by a subscriber while another `start()` was being announced ran both paths. The later call now wins.
- `settled()` never resolved when `previous()` cancelled the path (every earlier step skipped) and `onCancel` rejected.
- When a subscriber acted on the engine from inside an event, later subscribers got the events in the wrong order and could be left holding an old snapshot. **Events are now delivered in the order they happened**: those a subscriber causes arrive after every subscriber has had the current one, so after its own call returns rather than during it. `completed` and `suspended` can no longer arrive after the start of a path begun in answer to the event before them.
- `resetStep()` discarded what the user typed while the step was still loading. It now keeps it, and the step no longer starts out dirty.
- A guard or `fieldErrors` that read `engine.snapshot()` was called again from inside itself until the stack overflowed.
- A completed path's snapshot could show an edit made while `onComplete` ran, though it was never submitted. It now shows the data `onComplete` was given, as the `completed` event always did. If `onComplete` fails, the edit is kept.
