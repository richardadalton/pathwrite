# The annotated code book

How Pathwrite works, told through its own source. For people about to change it, or deciding whether to depend on it.

```sh
npm run book         # book/dist/pathwrite-code-book.html and .pdf (the PDF needs Chrome; CHROME_PATH overrides where)
npm run book:check   # the same checks, writing nothing
npm run book:accept  # after re-reading the passages about code that changed
```

## How it stays true

Code is never pasted in. A chapter names a declaration, and the build reads it from the source:

````
```source packages/core/src/index.ts PathEngine._navigate
from: text on the first line wanted
to: text on the last line wanted
```
````

`from` and `to` are optional. A program in `examples/` is shown with ```` ```example name ````: it is type-checked and run
against the source, and its real output is printed below it.

The build fails if a name or text no longer matches, or if any listing or output differs from the last one accepted
(`book.lock.json`).

## Outline

**The engine**

- [x] About this book
- [x] 1. What the engine remembers
- [x] 2. One press of Next
- [x] 3. When it goes wrong
- [x] 4. Starting, and starting again
- [ ] 5. Back, jumps, skipped steps and choices
- [ ] 6. Sub-paths
- [ ] 7. Telling everyone: events, observers and the snapshot
- [ ] 8. Saving and restoring the engine's state

**Around the engine**

- [ ] 9. The store
- [ ] 10. The React adapter and its shell, in depth
- [ ] 11. What differs in Vue, Svelte, Solid, Angular and React Native
- [ ] 12. How it is tested: scenarios, properties and parity

**Putting it together**

- [ ] 13. A sub-wizard, a StepChoice and a nested shell, end to end
- [ ] 14. The same path as a form and as a conversation
