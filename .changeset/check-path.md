---
"@daltonr/pathwrite-core": minor
"@daltonr/pathwrite-store": minor
---

**A path with a mistake in its definition no longer starts.** Two steps with the same `id` used to run, and report the wrong position. `start()`, `startSubPath()` and `restoreOrStart()` now throw, and the message lists every mistake: a path with no steps, a missing or repeated `id`, a `StepChoice` with nothing to choose from or a repeated form, and two different sub-paths with the same `id`. Sub-paths listed in `subPaths` are checked with the path.

The new `checkPath(path)` returns the same list, for a test of a workflow that has no app yet:

```ts
expect(checkPath(claimPath)).toEqual([]);
```

A name that Pathwrite does not use, such as `canMoveNxt`, is a warning in the console.

**Behaviour change:** a path that has one of these mistakes, and ran in spite of it, stops with an error. Saved drafts are not affected: `restoreOrStart()` checks before it reads the store.
