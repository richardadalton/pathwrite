# What 1.0 promises

> Pathwrite 1.0 is not released yet. Until it is, a new 0.x version can change anything, and the [changelog](../../packages/core/CHANGELOG.md) says what changed. This page describes what will hold from 1.0.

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

A security problem that cannot be fixed any other way is the one exception to the promises above. To report one, see the [security policy](../../SECURITY.md).

## Saved drafts

A draft can stay open for months, and Pathwrite may be updated several times in between. Any 1.x version opens a draft saved by any earlier 1.x version.

Your own workflow can change too. A draft opens on the step the user was on, or, if you removed that step, on the nearest earlier one they had visited. They are not shown a step that you added before that point: see [When the workflow has changed](../developer-guide/09-persistence.md#when-the-workflow-has-changed).

**Going back to an older version is not covered.** An older version may not be able to read a draft that a newer one saved. If it cannot, `restoreOrStart()` keeps the draft and tells your app.

## Supported frameworks

| Package | Versions |
|---|---|
| React | 18 and 19 |
| React Native | 0.76 and later |
| Vue | 3.3 and later 3.x versions |
| Angular | 17 to 22 |
| Svelte | 5.26 and later 5.x versions |
| Solid | 1.9.8 and later 1.x versions |

Every change to Pathwrite is tested on the oldest and the newest version in each row. Support for a new major version of a framework is added in a 1.x release, once Pathwrite has been tested on it. Support for an old one is dropped only in a major version of Pathwrite.

## When 2.0 comes

- What 2.0 removes is marked as deprecated in a 1.x version first, with what to use instead.
- 1.x gets fixes for security problems and lost data for six months after 2.0 is released.
- The changelog lists every breaking change, and what to do about it.
