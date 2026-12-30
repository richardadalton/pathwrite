---
"@daltonr/pathwrite-angular": minor
---

**Angular now checks what you use in a custom header, footer or completion template.** The snapshot and `actions` had no types there, so a misspelling such as `actions.back()` compiled and failed when the button was pressed. With `strictTemplates` it is now a compile error, and editors can suggest the names.

`s.data` can still be used freely, because a template cannot be told your data type. For typed data, render a component that calls `usePathContext<TData>()`.

A template that compiled with a mistake in it stops compiling. Nothing changes when the app runs.
