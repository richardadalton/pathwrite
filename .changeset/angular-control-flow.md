---
"@daltonr/pathwrite-angular": minor
---

`PathShell`'s template now uses Angular's built-in control flow (`@if`, `@for`) in place of `*ngIf` and `*ngFor`, which Angular has deprecated and plans to remove. What it renders is the same, and there is nothing to change in your app. Angular 17 to 22 are supported, as before; both ends of that range are now tested in CI.
