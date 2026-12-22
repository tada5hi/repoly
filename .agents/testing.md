# Testing

## Setup

- **Runner**: vitest, one config per package at `packages/<name>/test/vitest.config.ts`. Vitest does not find a config under `test/` by itself; the npm scripts pass `--config`.
- **Location**: `packages/<name>/test/unit/**/*.{test,spec}.ts`. A file outside that glob never runs.
- **`passWithNoTests` is on** while packages are empty; a package with code must have specs.
- No database or container is needed for `core` and `memory`.

## Running Tests

```bash
npm run test                                   # every package, through nx
npm run test -w packages/typeorm               # one package
npm run test -w packages/core -- test/unit/codec.spec.ts   # one file
npm run test:coverage -w packages/core         # v8 coverage over src/
```

## Philosophy

- Assert the contract, not what the implementation happens to do; a failing spec may be a real bug.
- **Fakes over mocks.** `@repoly/memory` is the fake of the repository contract. Consumers and repoly's own specs use it instead of `vi.fn()` / `vi.mock()`.
- **One contract suite, every implementation.** Behaviour the contract promises (save versus insert, conflicts, not-found, transactions) is specified once and run against both `memory` and `typeorm`, so the fake cannot drift from the real implementation. The suite is `packages/core/test/contract/`, imported by relative path from each implementation's specs (under `core` so that nx reruns them when it changes); it is not published.
- Behaviour that differs per database (row locks, unique-violation codes) must be tested on that database; a green sqlite run proves nothing about postgres or mysql locking.
