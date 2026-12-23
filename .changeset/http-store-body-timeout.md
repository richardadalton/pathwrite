---
"@daltonr/pathwrite-store": patch
---

**`HttpStore`'s `timeoutMs` and `signal` now cover reading the response body.** They stopped applying once the headers arrived, so a server that stalled part way through its reply left `load()`, and so `restoreOrStart()`, waiting for ever.
