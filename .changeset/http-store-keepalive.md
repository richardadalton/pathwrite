---
"@daltonr/pathwrite-store": patch
---

**A save made as the user leaves the page is less likely to be lost.** `HttpStore` sends its writes with `keepalive`, so the browser finishes them after the page has gone. Browsers allow this for up to 64 KB at a time; a larger state is sent as before.

The guide now recommends calling `flush()` on `visibilitychange`, which also covers switching apps on a phone, where `beforeunload` often never fires.
