---
"@daltonr/pathwrite-core": patch
---

Two places where the engine changed its snapshot without announcing it. Both were found by the committed-snapshot invariants once the test generator learned to call `suspend()` and `restart()`.

- **`suspend()` now emits `stateChanged`** (cause `"suspend"`) with the cleared snapshot, before the `suspended` event. It clears the error and sets `status` to `"idle"`, but used to emit only `suspended`, which carries no snapshot. So every adapter kept showing the error panel after the user chose "come back later".
- **`start()` over an active path, and `restart()`, keep the current path on screen until the new first step is found.** They used to drop the old path straight away and then evaluate the first step's `shouldSkip`, which may be async. In between, `snapshot()` returned `null` with no event to say so, and an adapter that re-read the engine in that window showed an empty shell. Now the start is announced at once as pending (`pending: { action: "start", phase: "entering" }`) over the old path, as every other navigation is, and the new path replaces it when its first step is found. A first-ever `start()` is unchanged.
