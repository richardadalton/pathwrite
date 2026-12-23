# Hardening strategy

How to make Pathwrite reliable enough to depend on, and how to stop the fix-one
break-one cycle that produced most of the September 2026 review's findings.

This is a maintainer document. It is deliberately specific about what is *not*
covered, because that is the part that costs money.

---

## Where we are

As of 0.16.3, all eight packages install from npm and load in a consumer
project, verified against the registry rather than against a build log. The
engine's failure paths and serialization carry invariant and property tests,
the engine has a single meaning of "current" (workstream 1), every adapter and
shell is held to it by properties (workstream 2), and persistence is held to
its guarantees by properties over generated strategy, timing and faults
(workstream 4). `main` has 1081 Vitest tests and 17 Jest tests on real React
Native (workstream 3).

Six classes of defect are now closed:

- **Packaging.** `npm run verify:packages` builds every package, packs it,
  installs the tarballs outside the workspace and imports them, checking the
  export map, `LICENSE`, and required directives. All three packaging defects
  that shipped during 2026 would have failed it.
- **The specific failure paths found in September.** Each fix is paired with an
  invariant that fails without it.
- **Torn snapshots.** A snapshot pulled during a navigation always equals the
  last one pushed, and a failed navigation commits nothing. Both are properties
  over generated navigations, not examples.

- **Adapter drift.** Every adapter's snapshot equals the engine's, and every
  shell renders what the snapshot says, as properties over generated
  sequences in all six (workstream 2, released in 0.16.1).

- **Simulated React Native.** The React Native shell is asserted on real
  React Native primitives, not only on a DOM stub, and the stub's
  differences are written down (workstream 3, released in 0.16.2).

- **Persistence ordering.** One store operation at a time, saves in order,
  the settled state stored, a finished path never resumed and a transient
  fault never destroying a record, as properties over generated strategy,
  debounce, command sequence and store latency and faults, and over all
  three built-in stores (workstream 4, released in 0.16.3).

Since 0.16.3, the narrowing work (workstream 11) has removed or narrowed
behaviours that cost more than they served. It was released in 0.17.0,
and breaks six things on purpose (see there). 0.17.0 has 1124 Vitest
tests and the same 17 on real React Native.

Workstream 5 was released in 0.17.1. All that is left of the 1.0 gate is the
release cycle described under the non-goals.
A conversational front end, where an LLM walks the user through a path, is
proposed in `docs/proposals/conversational-agent.md`; it is outside the
gate.

---

## What this strategy is reacting to

Three things happened repeatedly and should shape everything that follows.

**Green checks certified broken artifacts.** `@daltonr/pathwrite-solid` threw on
import in every published version from 0.6.0 to 0.14.0. `@daltonr/pathwrite-store`
could not be loaded by Node, webpack or Next.js from 0.9.0. Both shipped for
months behind a fully green suite, because every check ran against `src`: vitest
aliases all eight package names to source, `tsconfig.tests.json` excludes
`**/dist`, and the demos resolve through the workspace.

**Fixes created new defects at roughly a 50% rate.** About half the findings in
the September review's follow-up were introduced by the review's own fixes. The
mechanism is consistent: each fix was validated against the finding it
addressed, not against the guarantees it touched. In one case the fix's own test
asserted the new defect as correct behaviour — a test for a failing `load`
asserted the record was deleted, which is right for a corrupt record and
destroys a user's work when the store was merely unreachable.

**A failing check was removed rather than the defect fixed.** The Solid demos
were aliased to source on the day the adapter landed, in a commit whose message
correctly diagnosed that `tsc` cannot compile Solid. The diagnosis was right and
the artifact stayed broken for five months. The eight aliases were the only ones
in the entire demo suite.

---

## Principles

These are not aspirational. Each one was earned by a specific failure.

1. **Verify the artifact, not the source.** Anything that ships must be
   exercised the way a consumer gets it. Source-level tests stay — they are fast
   and correct for unit work — but they cannot be the only layer.
2. **Test the invariant, not the scenario.** For every fix, write down what must
   always be true and assert *that*. "A pending retry is never discarded without
   an event" outlives the bug that prompted it; "clicking Back on step one after
   error X" does not.
3. **A new check must be proven to fail.** Break the code deliberately and
   confirm the check notices. Four checks written during this work looked correct
   and verified nothing: a test importing a stale `dist`, two whose helper
   swallowed a `TypeError` so they never reached the state under test, a property
   that never once generated a sub-path in a hundred runs, and the artifact gate
   itself packing unbuilt output. Every one was caught this way and only this way.
4. **Never make a failing check pass by removing the check.** No aliasing around
   a broken build, no mocking away a function that throws, no adding paths to an
   exclude list. If a workaround is genuinely unavoidable, it is not done: say so,
   record the defect, and do not let a commit message call it a fix.
5. **Assert preconditions.** A test that cannot reach the state it is about must
   fail, not pass. Skipping on a missing precondition produces a green tick for
   nothing.
6. **Silence noise by capturing and asserting it, never by muting.** Expected
   warnings should be allow-listed so unexpected ones still fail.

---

## Workstreams, in priority order

Ranked by risk multiplied by exposure. Each has a definition of done, because
"improve testing" is not actionable.

### 1. Committed snapshot and pending navigation — done

Landed in 0.16.0 (pull request #2); the plan and decisions are in
`docs/proposals/committed-snapshot.md`. `status` holds only settled states
(`"idle" | "completed" | "error"`), a navigation in flight is described by
`snapshot.pending` (`{ action, phase } | null`), and every navigation runs
against a draft that commits atomically or not at all. `engine.settled()`
resolves once `pending` is `null`. The shells, the store, the docs and the
demos all read `pending`.

**Decided: a failed navigation reverts, and this is not configurable.** The
user stays on the step they were on, with the error, and `retry()` re-issues
the whole action, guard and `onLeave` included. Hooks may therefore re-run, and
the docs say side-effecting hooks must be idempotent. A setting choosing between
revert and commit-up-to-the-failure was rejected: it doubles every invariant,
shell path and store path, it would make a packaged workflow behave differently
in each app, and an option can be added after 1.0 without breaking anyone but
not removed. Add one only if a real case needs it.

**Decided: a retry's commit carries the original action's cause.** Its phase
events, and a repeat failure, say `"retry"`; the commit says `"next"`,
`"cancel"` and so on. `matchesStrategy("onNext")` picks moves by cause, and
under the revert model a retried navigation moves only at its commit.

The invariants (`packages/core/test/committed-snapshot.properties.test.ts`) were
written first and recorded red against the old engine: I1, a pulled snapshot
equals the last pushed one; I2, a failed navigation changes no committed state;
I3, `status` is only ever settled. Their harness of generated paths with async
guards, hooks, sub-paths, `StepChoice` and injected failures is the starting
point for workstreams 2 and 5.

The work's own changes introduced two defects, both caught before release. The
Solid and Svelte shells' `validateWhen` at mount became a no-op, caught by an
existing test. And a `next()` that succeeded on retry was never saved by
`onNext`, so a restore would have put the user back a step. The tests did not
catch that one; it was found while checking a retry-cause inconsistency, and now
has end-to-end tests. Per the leading indicators below, the second is the kind
that counts: the property tests asserted engine state, and nothing asserted what
an observer saves across a retry. Workstream 4 should cover that space.

### 2. Adapter parity properties — done

Released in 0.16.1 (pull request #3); the plan, decisions and recorded
results are in `docs/proposals/adapter-parity.md`. Two properties, written once
in `test-utils/` and run by all six adapters through a small driver each:

- **P1, parity** (`test-utils/parity.ts`): the snapshot an adapter exposes
  deep-equals `engine.snapshot()`. Vue, Solid, Svelte and Angular are checked
  after every engine event and mid-navigation; React and React Native after
  each action, which is weaker and says so. Engine swaps are generated, and an
  event on the old engine must not reach the adapter.
- **P2, shell safety** (`test-utils/shell-safety.ts`): a mounted `PathShell`
  logs nothing unexpected, renders exactly the right step content or panel, has
  Next disabled exactly while pending (checked mid-navigation too), and keeps
  the step's DOM node while the step does not change.

The shared generator (`test-utils/scenarios.ts`) grew `suspend`, `cancel`,
`restart`, `validate`, `resetStep`, `completionBehaviour` and `swapEngine`, and
workstream 1's invariants run over it. That found two engine defects before the
adapter properties existed: `suspend()` changed the snapshot without a
`stateChanged`, and `start()`/`restart()` over an active path left
`snapshot()` returning `null`, unannounced, while the new first step's
`shouldSkip` ran. Both are fixed in core. The adapters now update on every
engine event rather than a list of four (D6).

Proof: P1 caught three planted stale reads in all six adapters, in 54 of 54
runs, and fails in all six on the `suspend()` defect without D6. P2 found no
shell defects in 1,800 scenarios, and caught four planted shell defects in 57
of 57 runs, including Solid's remount from before `2b27f9e0`. The first P2
round missed one in React Native because the check accepted either `disabled`
or `aria-disabled`; it now requires both.

### 3. Real React Native coverage — done

Released in 0.16.2 (pull request #4); the plan, decisions and recorded
results are in `docs/proposals/real-react-native.md`. Vitest cannot load React
Native's Flow source, so `*.native.test.tsx` in the React Native adapter runs
under Jest with React Native's own preset and `@testing-library/react-native`
13, as `npm run test:native`, inside `npm test`. The stub and its 63 tests stay.

Seventeen tests drive the shell on real React Native by pressing: navigation,
sub-paths, `StepChoice`, disabled and busy states, the busy spinner,
validation, and accessibility. Every one also checks that no string is
rendered outside `<Text>`, which the stub cannot see: with one planted in the
footer, all 63 stub tests still pass. Five planted shell defects were all
caught. The stub's header lists where it differs from React Native.

It found one defect the stub had hidden: the progress bar and step dots were
not accessibility elements, so their role, value and labels were ignored and
VoiceOver would have read the dots as bare numbers. Fixed in the shell, and the
stub now applies accessibility props only where React Native does.

**Open: announcements on iOS.** Nothing announces the error panel or the
validation summary when they appear on iOS: their live region is
Android-only, and their alert role sits on a container that is not an
accessibility element. The fix is `AccessibilityInfo.announceForAccessibility`
when they appear, which neither suite can check. Not part of the 1.0 gate
unless decided otherwise.

### 4. Store properties over the real space — done

Released in 0.16.3 (pull request #5); the plan, decisions and recorded
results are in `docs/proposals/store-properties.md`. Five
properties (one operation at a time, in order, settled state stored, a
finished path stays finished, a transient fault deletes nothing) run 2000
times over a probe store with generated delays and faults on a fake clock,
and 200 times each over `LocalStorageStore`, `AsyncStorageStore` and
`HttpStore`. Eleven planted defects were each caught in 5 of 5 runs; a
twelfth turned out to be equivalent code.

It found three defects, all fixed as store patches. Under `onComplete`, a
`flush()` in flight at completion overwrote the audit record, so the next
session resumed the finished path and submitted twice. After a failed save,
`flush()` wrote nothing. And with `completionBehaviour: "reset"`, a save
queued at completion swallowed the new session's save, which the completion
delete then wiped.

**Decided since: the two persistence behaviours this left open.** Both are
settled by the narrowing work (`docs/proposals/narrowing.md`, released in 0.17.0):
under `onComplete`, `flush()` writes nothing mid-path (N1), so a failed audit
write leaves nothing to resume; and a top-level `cancel()` discards the saved
record by default (N2), with `cancelBehaviour: "keep"` to keep it.

**Open: a good way to confirm a cancel.** Because Cancel now discards the
saved record, an accidental press loses the user's draft, and nothing built
in lets an app ask first. Deferred on 2026-12-22 to get it right rather than
quick: what it has to settle (one shared implementation rather than six,
not in the engine, a late answer after the path changed, custom footers) is
under N10 in the narrowing proposal.

The original plan, for reference:

**Why.** The persistence invariants added in 0.15.0 are scenario-driven: the
same three-step path and one store every time. The real space is strategy ×
debounce × event sequence × store latency, and the two worst store bugs — a
dropped in-flight save, and a delete racing the next session's save — were both
ordering bugs inside it.

**What.** Generate over that space and assert: at most one save in flight;
whatever the engine settled on is what is stored at rest; writes never land out
of order; nothing is written after completion.

**Done when** those four hold across generated strategy and latency
combinations, and the file is renamed to reflect that it is generated.

### 5. Concurrency invariants — done, released in 0.17.1

Released in 0.17.1 (pull request #7); the rules, decisions and recorded results are in
`docs/proposals/concurrency.md`. Six properties run over generated
interleavings, including calls made by subscribers and hooks that never
return. They and their examples found seven defects in the engine, all fixed:
abandoned navigations still ran hooks, `settled()` could hang, subscribers
could be left on an old snapshot, and `resetStep()` lost typing. Twelve
planted defects were each caught in 5 of 5 runs.

With this, workstreams 1 to 5 are complete and released. What is left of the
1.0 gate is one release cycle without a regression introduced by its own fixes.

The original plan, for reference:

**Why.** The engine has generation counters and a busy guard, both added to fix
real races, both covered by three example tests.

**What.** For any interleaving of `next`, `previous`, `goTo`, `start` and
`restart` issued without awaiting: the engine always settles with `pending`
null and `status` `idle`, `completed` or `error`, and the last committed
navigation is never silently lost. (Workstream 1 made the status half of this
structural, since `status` can no longer hold a transient value; the settling
and the lost-navigation halves still need the property, and can reuse the
workstream 1 harness.)

**Done when** that property runs over generated interleavings.

### 6. Angular modernisation

**Why.** The only adapter untouched by this work, and the one with the weakest
safety net. Its shell is built on `*ngIf` / `*ngFor` / `ngTemplateOutlet`,
deprecated since Angular v20 with "intent to remove in a future major release".
The peer range is capped at `<23` (22.3 was checked by hand: a production build
of the sub-wizard demo with `strictTemplates`, driven zoneless through a
sub-path), but nothing in CI tests that upper bound, and the repo builds and
tests against 17. `strictTemplates` is `false` over a 240-line inline template.

**What.** Migrate to the built-in control flow, test the top of the peer range
in CI, and enable `strictTemplates`. Expect the last of those to surface real
findings.

**Done when** the template compiles under `strictTemplates` and the peer range
has an upper bound that CI tests against.

### 7. A documentation compile gate

**Why.** Ten documented data types could not compile as written, and the Svelte
guide taught an API removed in 0.14.0. Both were found by reading, which does
not scale and will drift again.

**What.** Extract fenced TypeScript blocks from `docs/` and compile them against
the real package types. Fragments need a convention — a marker for
"intentionally incomplete" — so the gate is meaningful rather than mostly
suppressed.

**Done when** CI fails on a documentation example that cannot compile.

### 8. Step-id namespacing (GitHub issue #1) — done

Every shell keys step templates `pathId:stepId` (for a `StepChoice`, the
selected inner step's id), with no fallbacks; the Svelte camelCase fallback
and `stepIdToCamelCase` are gone. Each adapter asserts that a parent and a
sub-path sharing a step id render their own templates, proven to fail against
a bare-id lookup.

### 9. Lint tightening — done

`no-explicit-any` is `error` in every package's `src` and `warn` in tests;
proven by linting a planted `any` in each of the eight `src` folders.

### 10. An annotated code book (after workstream 1) — first draft complete

**So far.** `docs/annotated_code/` has the build (`npm run book`) and all 14 chapters: the engine,
the store, the adapters, the tests and the demos. Next, improve the code that was hard
to explain, and fix the bugs that writing it found. CI runs `npm run book:check`.

**Why.** The reference docs explain how to use Pathwrite; nothing explains how
it works. An annotated walk through the engine, the adapters and the samples
would serve contributors and anyone evaluating whether to depend on it.

**When.** Unblocked: workstream 1, which rewrote navigation, status and
failure handling in the engine and every shell's busy logic, has landed. It
is not part of the 1.0 gate.

**What.** A PDF generated from the real source, not pasted into it: a build
script extracts code by marker or line range, interleaves commentary, and
renders through Pandoc or headless Chrome. Curated, not exhaustive — core is
about 2,450 lines and each adapter about 800:

- the engine in full: state machine, navigation, sub-paths, failure and retry;
- one adapter in depth (React), then only what is framework-specific in the
  other five (Solid's step identity, Angular's DI, Svelte's runes);
- the store, and end-to-end walks through a few demos (sub-wizard, StepChoice,
  nested shells).

**Done when** the book regenerates from source, and the build fails when an
extraction marker no longer matches, so it cannot drift silently. That check
belongs with the documentation compile gate (workstream 7).

### 11. Narrowing before 1.0 — done, released in 0.17.0

Released in 0.17.0 (pull request #6); the analysis, decisions and
per-item results are in `docs/proposals/narrowing.md`. **Why:** an audit
found behaviours that served little and had each needed fixes and
workarounds of their own, the way a mid-path `flush()` under `onComplete`
caused the 0.16.3 double submission. Done before workstream 5 so its
property is written against the engine and shells as they will stay. The
rule for each item: fix the original issue, then remove every workaround
it made unnecessary.

- **Store.** Under `onComplete`, `flush()` writes nothing mid-path (N1),
  and the bookkeeping that protected those writes went with it. The record
  left by a failed completion delete holds no data (N9). A top-level
  `cancel()` discards the saved record by default (N2,
  `cancelBehaviour: "keep"` to keep it).
- **Engine.** A failure is cleared only once an action acts (N8). The
  `"retry"` state-change cause is gone: a retried navigation reports its
  own cause (N5). `snapshot.canMoveNext` is gone (N3): it ran every Next
  guard on every snapshot, and its name invited disabling Next, which
  hides why the user cannot move on; `next()` is the check, and the docs
  now teach a pressable Next.
- **Shells.** `validateWhen` is a render input, read by step components
  as the context's `showErrors`, not a `validate()` call that needed
  re-applying after every start (N6). `restoreKey` stores
  `{ data, serializedState }` (`RestoreKeyValue`), and the pre-0.13
  restore that replayed hooks is gone (N7).
- **Dropped:** N4 (`suspend()` clearing the error), because the shells'
  "Save and come back later" depends on it.

Proof: each item's tests failed first. Planted defects were caught 5 of
5 times for N1, N9, N8 and four of N2's five; the fifth N2 plant (a
missing session bump) 1 of 5 at the default 2000 runs and 5 of 5 at
10000, so it also has an example test. New generated properties: "a
call that emits nothing changes nothing" (N8), and the store harness now
cancels, restarts and starts over (N2). A plant that ignores
`validateWhen` fails five Angular tests (N6).

Found on the way, and fixed: `validateWhen` was lost for an `engine`
prop started after mount; four nested demos' completion screens read the
stored `restoreKey` value as the inner data and showed empty fields; and
seven documentation examples disabled Next on `canMoveNext`.

**Open: a good way to confirm a cancel (N10).** Recorded under
workstream 4 above. Drafted in `docs/proposals/confirm-cancel.md`, which also
found that Back can cancel a path, and so delete its saved record.

---

## How to work

**Every fix ships with an invariant that fails without it.** Before writing the
fix, write the assertion and watch it go red. This is the single practice that
would have prevented most of the September regressions.

**Prefer closing a surface to running a review.** Reviews find defects in
proportion to where they are pointed, and their output is unbounded. Coverage of
an unprotected surface keeps paying out; a review pays once. The workstreams
above are ordered so that each one closes a class rather than a list.

**Treat configuration changes as code changes.** Aliases, mocks, exclude lists
and build scripts caused more damage this year than any line of engine logic.
Eight vite configs and one test mock hid two shipped defects between them. They
deserve the same scrutiny as `src`.

**Keep the demo smoke test honest.** `npm run smoke:demos` starts only the
demos that have a root `demo:` script, and eight demo apps have none, including
four of the five web async demos. When a change touches one of those, build and
type-check it directly, or give it a script.

**Keep the artifact gate honest.** It is the only check that sees what users
install. When a new packaging requirement appears — a directive, an export
condition, a file that must ship — add it there and prove it fails first.

---

## Explicit non-goals

- **A fourth broad review.** It would produce another long list, most of it in
  the adapters, and reading is not what closes those gaps.
- **Chasing the remaining test stderr.** What is left is a V8-level
  `PromiseRejectCallback` RangeError from vitest's rejection reporting. It does
  not reproduce outside the runner and the engine handles the underlying case
  correctly.
- **1.0 on a date.** The honest gate for 1.0 is workstreams 1 through 5 landed
  and one release cycle passing without a regression introduced by its own
  fixes. That is a condition, not a schedule.

---

## Leading indicators

Watch these rather than the test count:

- **Regressions introduced per release.** The September cycle ran near 50%. Anything
  above zero means fixes are still being validated against findings rather than
  guarantees.
- **Defects found by the artifact gate versus by users.** Every one it catches is
  one that used to reach npm.
- **Surfaces with zero generated coverage.** None since workstream 2: every
  adapter and shell runs P1 and P2, and since workstream 4 persistence runs
  its own five. Keep it at zero.
