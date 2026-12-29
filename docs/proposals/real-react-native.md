# Real React Native coverage

Implementation plan for workstream 3 in `STRATEGY.md`. Status: **approved 2026-12-21** (D1–D6 as recommended).

---

## The gap

The React Native adapter has 63 tests, and none of them loads React Native. `vitest.config.mts` aliases `react-native` to a hand-written stub, `packages/react-native-adapter/test/__mocks__/react-native.ts`, 83 lines that turn each component into a DOM element:

| Shell uses | The stub renders | What that hides |
|---|---|---|
| `View`, `ScrollView`, `KeyboardAvoidingView` | `<div>` | layout and keyboard behaviour, and anything React Native rejects that the DOM accepts |
| `Text` | `<span>` | text rules: React Native requires every string to sit inside `<Text>`, and the DOM does not care |
| `Pressable` | `<button onClick={onPress} disabled>` | how a real press is delivered, and whether `disabled` blocks it |
| `ActivityIndicator` | nothing | the busy spinner is never rendered, so never asserted |
| `Platform` | always `ios` | every Android branch |
| `StyleSheet.create` / `flatten` | returns its argument | style arrays with `false` or `null` entries |
| accessibility props | `aria-*` attributes, by the stub's own mapping | whether the props reach React Native's accessibility tree as the shell intends |

The accessibility work in 0.15.0 (roles, labels, `busy`, live regions) is asserted only through that last row. The P2 shell property from workstream 2 has the same limit: when it checks that Next's `disabled` and `aria-disabled` both match `pending`, both are attributes the stub invents.

Real React Native 0.76.9 is already installed as the adapter's dev dependency. It is simply never run.

---

## What was checked before writing this

- **Vitest cannot load it as is.** A throwaway test importing `react-native` under Vitest fails on React Native's first line of Flow syntax (`import typeof`, "Expected 'from', got 'typeOf'"). Getting past that needs a Flow-stripping transform, and then React Native's native modules still have to be replaced: its Jest setup (`react-native/jest/setup.js`) mocks 22 of them.
- **Most of the Jest route is already installed**, pulled in by the demo apps: `babel-jest` 29.7, `@babel/core` 7.26, `@react-native/babel-preset` 0.76.9, and React Native's own `jest-preset.js`. Missing are `jest` itself, `react-test-renderer` and `@testing-library/react-native`.
- **The testing library's current major does not fit.** `@testing-library/react-native` 14 needs React 19 and React Native 0.78 or later. The adapter is tested against React 18.3 and React Native 0.76. Version 13.3.3 needs React 18.2 or later, React Native 0.71 or later, Jest 29 and `react-test-renderer`, which all fit.

---

## The plan

A second, small test suite that renders the React Native `PathShell` on real React Native primitives, through React Native's Jest preset and `@testing-library/react-native`. The stub and its 63 tests stay: they are fast, and they carry the parity and shell properties. The new suite answers the one question they cannot, which is whether the shell behaves the same on the real thing.

Then a written list of where the stub and React Native differ, each one either fixed in the stub, fixed in the shell, or recorded as an accepted difference.

---

## Decisions needed

**D1. Which test runner.**
*Recommendation:* Jest, for this suite only. React Native supports Jest through its own preset, which handles Flow, the native-module mocks and the test environment. A Vitest route would rebuild that preset by hand, with `vi.mock` in place of its 22 mocks, and would break whenever React Native changes them. The cost is a second runner in the repository. It is confined to one package, with its own `jest.config.js` and `babel.config.js`, and runs only files named `*.native.test.tsx`, so Vitest and Jest never pick up each other's files.

**D2. Versions.**
*Recommendation:* `jest` 29.7 (matching the installed `babel-jest`), `react-test-renderer` 18.3.1 (matching React), `@testing-library/react-native` 13.3.3, all pinned in the React Native adapter's `devDependencies`. Moving to version 14 waits until the adapter is tested on React 19, which is its own change.

**D3. Where it runs.**
*Recommendation:* inside `npm test`, between Vitest and the type checks, so `prepublish:check` and CI run it with no new step. If the Jest start-up adds more than about 15 seconds, it moves to its own script, still run by CI and by `prepublish:check`.

**D4. What the suite covers.**
*Recommendation:* examples, not properties, covering what the stub approximates:

- **Navigation:** start, Next, Back, Cancel, completion panel, empty state, a sub-path and its return, driven by pressing the real `Pressable`s.
- **Disabled and busy states:** during an async guard, Next, Back and Cancel are disabled, a press on them does nothing, and the button reports busy. Next stays pressable on an invalid step ("punish late").
- **Accessibility:** roles, labels and states through the testing library's role and state queries (`getByRole("button", { name })`, `toBeDisabled`, `toBeBusy`), the error panel's alert role and live region, and the progress bar's value.
- **The busy spinner:** `ActivityIndicator` is rendered while pending without a `loading` label, which the stub cannot show.
- **Text:** every string the shell renders sits inside `<Text>`.

That is roughly 20 tests, many of them ports of existing stub tests, so each pair asserts the same thing against both.

**D5. P2 under real React Native.**
*Recommendation:* not in this workstream. P2 inspects the DOM (`querySelector`, `textContent`), and the testing library's tree is not a DOM, so it would need a second inspection layer, and the shared console helper imports Vitest. Recorded under "Out of scope" so it is not lost.

**D6. What happens to a difference.**
*Recommendation:* each difference the new suite finds is decided one at a time. If the shell is wrong on real React Native, fix the shell, with a changeset and a test that fails without the fix. If the stub is wrong in a way its tests rely on, fix the stub to match React Native. If it is harmless (styling, layout), record it. The list goes at the top of the stub file, so whoever reads the stub sees what it does not model.

---

## Proving the suite fails

As with workstreams 1 and 2, each part is shown to catch a defect, by planting one in the shell and reverting it:

- give Next `disabled={false}` while pending, which fails the disabled and press tests;
- drop Next's `accessibilityRole` or its `accessibilityState.busy`, which fails the accessibility queries;
- render a bare string outside `<Text>` in the footer, which must fail the text check;
- show the wrong step's content, which fails navigation.

The bare-string plant matters most, because the stub cannot catch it. If neither React Native's renderer nor the testing library rejects it under Jest, the text check is written explicitly, as a walk over the rendered tree, and its plant must still fail.

---

### Results (recorded 2026-12-21)

**Tooling.** The suite runs under Jest 29.7 with React Native's preset, `react-test-renderer` 18.3.1 and `@testing-library/react-native` 13.3.3, as `npm run test:native`, inside `npm test`. It takes about 2.5 seconds. One trap, now guarded: Jest treats any `__mocks__/react-native.ts` under its roots as a mock of the real module, so the first run quietly rendered the stub's `<div>`s again. The config ignores that folder, and a guard test fails if the rendered tree holds DOM elements instead of React Native's host components; with the folder not ignored, it does.

**Finding: the progress bar and step dots were not accessibility elements.** Their `View`s carried `accessibilityRole="progressbar"`, an `accessibilityValue` and labels such as "Step 1 of 2, current", but none was `accessible`, and React Native applies those props only to an accessibility element. VoiceOver would have read the dots as "1", "2" and never announced the bar. The stub turned the props into `role` and `aria-label` attributes on any element, so its tests passed. Fixed in the shell (`634c3289`, react-native patch changeset), and the stub now maps them only on accessibility elements, as React Native does. With the shell fix undone, two stub tests and two real tests fail.

**Differences between the stub and React Native**, now listed at the top of the stub:

| Difference | Handled by |
|---|---|
| Accessibility props applied to any element | stub fixed to match React Native |
| A bare string outside `<Text>` renders in the DOM and throws on React Native | checked by the real suite only; with one planted in the footer, all 63 stub tests still pass |
| `ActivityIndicator` renders nothing | checked by the real suite |
| `Platform.OS` is always `"ios"` | recorded: React Native's preset is iOS too, so no suite covers Android |
| Announcements are not modelled | recorded, and raised below |
| `Pressable` as a DOM `<button>` | agrees: `disabled` blocks a press in both |
| Layout and styles | recorded as harmless |

**Not fixed, for a decision.** The error panel and the validation summary carry `accessibilityRole="alert"` and an `accessibilityLiveRegion`. A live region is Android-only, and the alert role sits on a container that is not an accessibility element (making it one would hide its buttons from VoiceOver). So on iOS nothing is announced when either appears. The usual fix is to call `AccessibilityInfo.announceForAccessibility` when they appear. That is new behaviour, which neither suite can check, so it is left as a decision rather than made here.

**Planted reds**, each in the shell, against the real suite, reverted afterwards. All five were caught:

| Planted defect | Failing tests |
|---|---|
| Next not disabled while pending | the disabled and busy test (a second press does nothing either way, because the engine ignores a `next()` while one is pending) |
| Next without `accessibilityRole` | 10 |
| Next without `accessibilityState.busy` | the disabled and busy test |
| A bare string in the footer | 15 (every test that reaches a footer) |
| The wrong step's content | 6 |

The suite is examples, not generated, so one round is conclusive.

## Order of work

1. **Tooling.** Add the three dev dependencies, `jest.config.js` and `babel.config.js` in `packages/react-native-adapter`, and one smoke test that renders `PathShell` on real React Native and presses Next. Record the Jest start-up time (D3).
2. **Port and add the tests** in D4.
3. **Collect the differences.** Every test that passes on the stub and fails on React Native, or the reverse, goes on the list, and is handled per D6. Each shell fix gets its own commit.
4. **Plant the reds** above, and record them here.
5. **Wire it in:** `npm test`, CI and the `prepublish:check` gate. Add a changeset if the shell changed.
6. **Docs:** the stub's header, `CLAUDE.md`'s command list, and `STRATEGY.md`.

On a branch, as one pull request.

---

## Risks

- **Workspace hoisting.** The demo apps use Expo 54, which expects React 19 and a newer React Native, and its Babel and Jest pieces sit in the root `node_modules`. If Jest resolves the wrong React or React Native, pinning in the adapter package may not be enough, and the config needs explicit `moduleDirectories` or `moduleNameMapper` entries. Step 1 finds out.
- **Two runners drift.** A test added to the wrong file name runs under the wrong runner, or not at all. The file-name split (D1) and a check that Jest found at least the expected number of tests guard against that.
- **The preset's mocks are still mocks.** React Native's Jest preset replaces native modules too, so this is real React Native components and accessibility props on a test renderer, not a device. It closes the gap between the stub and React Native's JavaScript layer, not the gap to iOS and Android.

---

## Out of scope

- **Device or emulator testing** (Detox, Maestro).
- **React 19 and React Native 0.78+**, and with them `@testing-library/react-native` 14.
- **P2 and P1 under the real runtime** (D5).
- **The React Native demo apps.** `npm run smoke:demos` covers their start-up.
