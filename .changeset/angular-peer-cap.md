---
"@daltonr/pathwrite-angular": patch
---

Cap the Angular peer ranges (`@angular/core`, `@angular/common`, `@angular/forms`) at `<23`. The adapter has been checked on Angular 22.3: a production build with `strictTemplates`, and a run through a sub-path with Angular's default zoneless change detection. Angular 22 marks `*ngIf` and `*ngFor`, which the shell still uses, for removal in a future major, so the open `>=17.0.0` range would have let a consumer install a release the adapter cannot run on.
