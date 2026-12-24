# 12. How it is tested

Most of the tests are ordinary: set something up, do something, check the result. This chapter is about the others, because they're why the promises at the end of each chapter can be believed.

Ordinary tests check the cases somebody thought of. The bugs that got through were in the cases nobody did, such as a hook that throws, or an error that's cleared without telling anyone. So for the engine's hardest promises, the tests don't list cases. They state a rule, generate hundreds of paths and button presses at random, and look for one that breaks it. The library that does this is called fast-check. When it finds a failure, it also makes it smaller, removing steps and presses for as long as it still fails.

## Making up a path

A scenario describes a path and what a user does to it:

```source test-utils/scenarios.ts Scenario
```

```source test-utils/scenarios.ts StepSpec
```

So one step might have a guard that throws the first time, and an `onEnter` that always fails. From a description like that, `buildPaths` makes real definitions. This is how it makes a hook:

```source test-utils/scenarios.ts buildPaths
from: const hook = 
to: };
```

The calls to `observe` are the clever part. A test can only look at the engine from outside, before and after something happens. But the promise that a navigation in progress is invisible is about the *middle*. So each generated hook, while it's running, looks at the engine and records what it sees.

## The engine's rules

Three rules come from chapter 2:

- **I1.** What you get by asking equals what was last announced, and shows only positions that have been committed.
- **I2.** A navigation that fails commits nothing.
- **I3.** You only ever see a settled status.

They're checked after every generated action, and from inside every hook. The heart of the first is this comparison:

```source packages/core/test/committed-snapshot.properties.test.ts runScenario
from: if (lastPushed !== undefined
to: );
```

A second set covers calls that overlap (chapters 3 and 4). There, every guard and hook stops and waits, and the generated list decides when each is let go. Fast-check is choosing the *order* in which slow things finish, which is what's nearly impossible to do by hand. One of the rules is worth quoting, because it's what a user would want if they could say it: *an accepted navigation is not lost*. However the calls overlap, the end is the same as if the ones that were accepted had been made one at a time.

The store has its own set (chapter 9), with a pretend store that's slow and fails at random.

## Did it really test anything?

A generated test has a way of going wrong that ordinary ones don't. If the generator never happens to make a failing hook, a rule about failing hooks passes and proves nothing.

So each suite counts what it has met, and fails if a count is zero:

```source test-utils/parity.ts ParityReached
```

This isn't a formality. Finishing a sub-path turned out to be rare among random button presses. A mistake put into the Vue adapter on purpose was caught in only 7 of 10 runs of a hundred paths. With five hundred it was caught every time, so five hundred it is. A scenario that always finishes is also added to every run.

## One test, six adapters

The adapters' main promise is *parity*: what they show is what the engine has. The test for it is written once:

```source test-utils/parity.ts runParityScenario
from: for (const [name, shown] of Object.entries(exposed))
to: );
```

Each adapter supplies a *driver*, a few lines that say how to mount it, read it and give it another engine. This is Vue's:

```source packages/vue-adapter/test/parity.properties.test.ts vueDriver
```

A seventh adapter would get all of these tests for the price of a driver.

React is compared differently. Vue, Solid, Svelte and Angular can be read the moment something changes, so they're checked after each event and inside each hook. React shows a change when it next draws, so it's checked after each action.

The shells have a similar test. It drives a real `PathShell` and checks that the step on the page is the engine's step, that Next is disabled exactly while something is pending, that errors show the error panel, and that the step's element isn't replaced while the step stays the same. The rules for confirming a cancel are also written once and run on all six.

## What this doesn't catch

A test like this knows only about the things its generator does:

- No generated step changes data as it appears, which is how a gap in React's hook (chapter 10) went unnoticed until this book was written.
- No generated shell has another shell inside it, so nothing tried `restoreKey` with a sub-path, which lost the user's work until this book was written. The rules for it now have a generated test of their own, without a shell.
- The web shells run in jsdom, a simulation of a browser. It has no layout, and no screen reader.

The first two were found by reading the code closely enough to explain it. Generated tests are very good at the sequences you wouldn't think of, made from the pieces you did.

## Keeping the noise down

Many tests cause warnings on purpose. If they were all printed, nobody would notice a new one, and if they were all hidden, nobody could. This helper hides the ones a test expects, and fails for any other:

```source test-utils/console.ts captureExpectedConsole
```

## The other checks

- **Types are tested too.** Files named `*.test-d.ts` check that wrong code doesn't compile, for example that `setData` rejects a key that isn't in your data.
- **React Native runs twice:** quickly against a stand-in for React Native, and again with the real library, because some mistakes only show there. A piece of text outside a `<Text>` is fine in the first and crashes the second.
- **The packages are checked as they'd be published,** not just as source.
- **This book is a check of a kind.** It fails to build when the code it describes has changed.

## What you can rely on

- The rules about commits, failures, overlap and saving are checked against thousands of generated situations on every change.
- All six adapters pass the same tests, not similar ones.
- A generated test that stops reaching the situations it's about will fail.
