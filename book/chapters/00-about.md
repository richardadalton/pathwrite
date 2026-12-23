# About this book

Pathwrite runs multi-step flows: wizards, checkouts, approvals, claims. The documentation explains how to use it. This book explains **how it works**, by walking through the code that does it.

It is for two kinds of reader: someone about to change Pathwrite, and someone deciding whether to depend on it. You need to be comfortable with TypeScript and promises. You don't need to have used Pathwrite, but it helps to have read the [core concepts](https://github.com/richardadalton/pathwrite/blob/main/docs/getting-started/core-concepts.md).

## Just enough Pathwrite

You describe a flow as a `PathDefinition`: an object with an id and a list of steps. A `PathEngine` runs it. You call `next()`, `previous()` and `setData()`, and read where you are from `snapshot()`.

A step can carry functions, and the engine calls them at set moments:

| Function | When it runs | What it's for |
|---|---|---|
| `shouldSkip` | Before a step is entered | Leave the step out |
| `onEnter` | As the step is entered | Load or prepare data |
| `fieldErrors` | On every snapshot, and on Next if there is no `canMoveNext` | Say what's wrong with each field |
| `canMoveNext` | When the user presses Next | Allow or refuse the move |
| `onLeave` | After the move is allowed | Save, or tidy up |

In this book, `canMoveNext` and `canMovePrevious` are called **guards**, and `onEnter` and `onLeave` are called **hooks**. Most of them can be asynchronous, and that one fact causes most of the engine's difficulty. A guard may be waiting for a server when the user types, presses Back, or closes the page.

## The code is real

Nothing here is a copy. Each listing is read from the source when the book is built, and shows its file and line numbers. The longer comments above each function are left out, because the text around the listing does their job.

The examples are complete programs. They run against the same source each time the book is built, and what you see under "It prints" is what they printed.

If the code behind a passage changes, the build stops until somebody has read that passage again.

## What's in it

The first eight chapters cover the engine, the next four what surrounds it, and the last two put it all to work:

1. **What the engine remembers:** its state, and the view of it that everyone else gets.
2. **One press of Next:** a navigation from start to finish.
3. **When it goes wrong:** failure, retry, and work that is overtaken.
4. **Starting, and starting again:** how a path begins, and how one replaces another.
5. **Back, jumps, skipped steps and choices:** the other ways to move.
6. **Sub-paths, and how paths end:** finishing, cancelling, and asking first.
7. **Telling everyone:** events, observers, and working out a snapshot.
8. **Saving and restoring:** turning the engine's state into data, and back.
9. **The store, and services:** when to save, and what to do when it fails.
10. **The React adapter and its shell:** showing a snapshot, and a ready-made page to go with it.
11. **The other five adapters:** what's different, and why.
12. **How it is tested:** rules, made-up paths, and one test for six adapters.
13. **Three demos, end to end:** sub-paths, a choice, and a shell inside a shell.
14. **The same path as a form and as a conversation:** the engine with no screen at all.

The book is honest about weaknesses. Where the code has a known problem, the chapter says so.
