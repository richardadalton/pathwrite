# Contributing to Pathwrite

Thank you for contributing to Pathwrite.

## Contributor License Agreement

By submitting a pull request, issue, or any other contribution to this repository, you agree to the following terms.

### 1. Grant of copyright licence

You grant Richard Dalton ("the Maintainer") a perpetual, worldwide, irrevocable, non-exclusive, royalty-free licence to reproduce, prepare derivative works of, publicly display, publicly perform, sublicense, and distribute your contribution and any derivative works, including as part of commercial software products built on or around Pathwrite.

### 2. Grant of patent licence

If your contribution includes any patented inventions, you grant the Maintainer a perpetual, worldwide, irrevocable, royalty-free licence under those patents to make, use, sell, and distribute your contribution as part of this project and any products derived from it.

### 3. You own your contribution

You confirm that:

- you are the sole author of the contribution, or have the right to submit it on behalf of your employer or another rights holder;
- the contribution does not, to the best of your knowledge, infringe the intellectual property rights of any third party;
- if your employer has rights to intellectual property you create, you have received permission to make this contribution.

### 4. No obligation

Granting these rights does not obligate the Maintainer to use, include, or distribute your contribution. The Maintainer may reject or modify contributions at their discretion.

### 5. Your rights are unchanged

You retain copyright in your contribution. This agreement grants the Maintainer a licence to use it — it does not transfer ownership.

---

## Practical guidelines

- Open an issue before starting significant work, so we can align on approach.
- Run `npm test` before submitting. All tests must pass.
- Follow the existing code style — TypeScript strict mode, no `any` unless unavoidable.
- Keep commits focused. One logical change per commit.
- Update tests and documentation alongside code changes.
- Pair every fix with an invariant test that fails without it, and watch it fail
  before writing the fix. See [STRATEGY.md](STRATEGY.md) for why.
- Never make a failing check pass by removing the check — no aliasing around a
  broken build, no mocking away a function that throws, no adding paths to an
  exclude list.
- `npm run verify:packages` is the only check that exercises what users install.
  Anything that must survive into a published tarball belongs there.

For questions, open a GitHub issue.
