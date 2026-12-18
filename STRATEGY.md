# Hardening strategy

How to make Pathwrite reliable enough to depend on, and how to stop the fix-one
break-one cycle that produced most of the September 2026 review's findings.

This is a maintainer document. It is deliberately specific about what is *not*
covered, because that is the part that costs money.

---

## Where we are

As of 0.15.0, all eight packages install from npm and load in a consumer
project, verified against the registry rather than against a build log. The
engine's failure paths, serialization and the persistence data-loss paths carry
sixteen invariant and property tests. There are 1048 tests in total.

Two classes of defect are now closed:

- **Packaging.** `npm run verify:packages` builds every package, packs it,
  installs the tarballs outside the workspace and imports them, checking the
  export map, `LICENSE`, and required directives. All three packaging defects
  that shipped during 2026 would have failed it.
- **The specific failure paths found in September.** Each fix is paired with an
  invariant that fails without it.

Nothing else has changed. The list below is what remains.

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

### 1. Committed snapshot and pending navigation

**Why.** The engine has two meanings of "current", and they disagree during a
navigation. Into a step with an async `onEnter`, the events say
`a/validating → a/leaving → b/idle`: the old step stays visible until the new
one is entered. But `engine.snapshot()` pulled mid-flight returns
`b/entering` with the data `onEnter` has not yet patched. Anything that pulls
during a navigation — an adapter re-seeding from a late or swapped engine,
`restoreKey` saving, any event emitted mid-flight — sees a step that was never
committed.

The missing concept already leaks everywhere: the store filters out transient
statuses before saving, restore accepts only settled states, suspend works only
on a settled engine, the shells test `status !== "idle"` about 35 times to mean
"busy", and workstream 5 exists to prove the engine never sticks in a transient
status. Solid 2 adds a concrete reason: it commits signal writes at a flush and
coalesces them, so an adapter mirroring a status-per-phase engine cannot promise
the snapshot it shows equals the engine's at every moment.

**What.** Separate what is committed from what is in flight, as Solid 2 does
with a value and `isPending`:

- The snapshot always describes the last committed state. `status` holds only
  settled states: `"idle" | "completed" | "error"`.
- A new `snapshot.pending` describes the navigation in flight:
  `{ action, phase } | null`, with `phase` one of `validating`, `leaving`,
  `entering`, `completing`.
- A navigation commits atomically: the step index, the `onLeave` patch, skipped
  steps and the `onEnter` patch become visible in a single emit. Pulled and
  pushed snapshots cannot disagree.
- `await engine.settled()` resolves once `pending` is `null`, for tests,
  server rendering and the store.

Every shell's busy check becomes `snapshot.pending !== null`, and the store's
settled filter becomes `pending === null`. It is breaking across the core API,
every shell and the store, which is why it comes before 1.0.

**Decided: a failed navigation reverts, and this is not configurable.** Today an
`onEnter` failure leaves the user on the *new* step, with the old step's
`onLeave` patch already applied, and `retry()` re-runs only `onEnter`. Under
this workstream nothing commits on failure: the user stays on the step they were
on, with the error, and `retry()` re-issues the failed action (`pending.action`)
from the start, guard and `onLeave` included. The per-phase retry closures go.

Rejected, *commit up to the failure*: it leaves the user on a step whose
`onEnter` never finished, rendering without the data it loads, which is the
torn state this workstream removes.

Rejected, *a setting choosing between the two*: it doubles every invariant,
property, shell path and store path; an engine-level setting would make a
packaged workflow behave differently in each app that runs it; and an option can
be added after 1.0 without breaking anyone, but not removed. Add one only if a
real case needs it.

The cost is that hooks may re-run on retry. A pure `onLeave` is unaffected,
because its patch is applied only on commit. A side-effecting one (a POST that
succeeds before the next step's `onEnter` fails) runs again, so hooks must be
idempotent, and the docs must say so.

**Order of work.** Write the invariants before touching the engine: *a pulled
snapshot always equals the last pushed one*, and *a failed navigation changes
committed state at all*. The first already
fails against today's engine (the `b/entering` read above), so it is proven red
from the start. Then make the change.

**Done when** transient phases exist only in `pending`; both invariants run over
generated navigations with async guards and hooks; the shells, store and docs
use `pending`; and the docs state that a failed navigation reverts and that
hooks may re-run on retry.

This comes first because it changes what workstreams 2 and 5 assert: parity
compares committed snapshots, and "settles to a non-transient status" becomes
"settles with `pending === null`".

### 2. Adapter parity properties

**Why.** Six adapters, roughly 250 tests, all example-based, zero property
tests. This is the largest surface with no generated coverage, and it is where
users actually touch the library. The Solid remount bug and the React staleness
window both lived here.

**What.** One shared property, written once and imported by all six: *for any
sequence of engine events, the snapshot the adapter exposes equals
`engine.snapshot()` at that moment.* Add a second for the shells: *rendering any
reachable snapshot never throws.*

**Done when** all six adapters run both properties over generated event
sequences, and each has been proven to fail by deliberately introducing a stale
read.

### 3. Real React Native coverage

**Why.** Every React Native shell test runs against a hand-written stub in
`test/__mocks__/react-native.ts`. No real React Native code is exercised
anywhere. An entire published adapter is covered only by simulation, and the
accessibility work added in 0.15.0 is asserted through an approximate ARIA
mapping rather than the platform APIs.

**What.** Add `@testing-library/react-native` alongside the stub. Keep the stub
for fast unit work; add one real-runtime suite covering the shell's navigation,
disabled states and accessibility props.

**Done when** the shell's core behaviour is asserted against real RN primitives
at least once, and the stub's divergence from them is documented.

### 4. Store properties over the real space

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

### 5. Concurrency invariants

**Why.** The engine has generation counters and a busy guard, both added to fix
real races, both covered by three example tests.

**What.** For any interleaving of `next`, `previous`, `goTo`, `start` and
`restart` issued without awaiting: the engine always settles with `pending`
null and `status` `idle`, `completed` or `error`, and the last committed
navigation is never silently lost. (Workstream 1 makes the status half of this
structural; the settling and the lost-navigation halves still need the
property.)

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

### 10. An annotated code book (after workstream 1)

**Why.** The reference docs explain how to use Pathwrite; nothing explains how
it works. An annotated walk through the engine, the adapters and the samples
would serve contributors and anyone evaluating whether to depend on it.

**When.** Not before workstream 1 lands. That workstream rewrites navigation,
status and failure handling in the engine, which is the code most worth
annotating, and changes every shell's busy logic.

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
- **Surfaces with zero generated coverage.** Six adapters today. This should
  reach zero.
