---
"@daltonr/pathwrite-core": minor
---

**Two parts of the public types that were never used are gone.** Nothing changes when the code runs.

- `StateChangeCause` no longer includes `"restart"`, which was never sent: `restart()` reports `"start"`. If you compared `event.cause` with `"restart"`, that check never matched, and TypeScript now reports it as an error. A restart gives the path a new `snapshot.runId`, if you need to notice one.
- `SerializedPathState` no longer has a top-level `subPathMeta`, which was never written. The one inside each `pathStack` entry, which holds a sub-path's `meta`, is still saved and restored.
