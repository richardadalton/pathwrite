---
"@daltonr/pathwrite-solid": patch
---

Cap the `solid-js` peer range at `<2`. Solid 2.0 became npm's `latest` on 6 December 2026. It no longer exports `solid-js/web` and removes APIs the adapter uses, such as `onMount` and `on`. With the open `>=1.8.0` range, a fresh install pulled in Solid 2, and the adapter threw on import. Solid 2 support will come in a later release.
