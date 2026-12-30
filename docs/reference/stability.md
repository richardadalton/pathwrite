# What 1.0 promises

> **Draft.** Pathwrite 1.0 is not released yet. Until it is, a new 0.x version can change anything, and the [changelog](../../packages/core/CHANGELOG.md) says what changed. This page describes what will hold from 1.0.

You can update to any later 1.x version without changing your code, and without your users losing work they have saved. A change that would break either waits for 2.0.

All eight packages have the same version number. Keep them on the same version in your app.

## What is covered

| | The promise within 1.x |
|---|---|
| **Functions, options and components** | Everything these docs describe keeps working, and so do the types it takes and returns. |
| **Rules and hooks** | They run at the same points in a navigation, with the same information. |
| **Events** | They fire for the same reasons and in the same order. |
| **Saved drafts** | A later version opens a draft saved by an earlier one. |
| **Styling** | The [CSS custom properties](./shell-css.md) keep their names and meaning, and so do the class names these docs mention. |
| **Framework versions** | A framework version that is supported stays supported. |

New options, events and fields can be added at any time, so ignore an event type you do not know.

## What can change at any time

- Anything exported from a package that these docs do not mention. It is there for Pathwrite's own packages to use.
- The wording of error messages and console warnings. To tell errors apart, use their class, such as `NewerStateError`, and not their text.
- The default look and wording of `PathShell`, and the HTML inside it. If your app or your tests need exact wording, set it with `labels`.
- Behaviour that contradicts these docs. That is a bug, and it gets fixed. If a fix could affect working apps, the changelog says so.

A security problem that cannot be fixed any other way is the one exception to the promises above.

## Saved drafts

A draft can stay open for months, and Pathwrite may be updated several times in between. Any 1.x version opens a draft saved by any earlier 1.x version, or by 0.4 or later.

Two things are outside the promise:

- **Going back to an older version.** An older version may not be able to read a draft that a newer one saved. If it cannot, `restoreOrStart()` [keeps the draft](../developer-guide/09-persistence.md) and tells your app.
- **Changes to your own workflow.** A draft records its position as a step number. If you add, remove or move a step that comes before it, the draft opens on a different step. To avoid that, give the changed workflow a new path `id`, and pass the old definition to `restoreOrStart()` in `pathDefinitions` for as long as drafts of it are open. They then finish on the workflow they started on. Do not change the `id` alone: a draft whose path cannot be found is deleted.

## Supported frameworks

| Package | Versions |
|---|---|
| React | 18 and 19 |
| React Native | 0.72 and later |
| Vue | 3.3 and later 3.x versions |
| Angular | 17 to 22 |
| Svelte | 5 |
| Solid | 1.8 and later 1.x versions |

Support for a new major version of a framework is added in a 1.x release, once Pathwrite has been tested on it. Support for an old one is dropped only in a major version of Pathwrite.

## When 2.0 comes

- What 2.0 removes is marked as deprecated in a 1.x version first, with what to use instead.
- 1.x gets fixes for security problems and lost data for six months after 2.0 is released.
- The changelog lists every breaking change, and what to do about it.
