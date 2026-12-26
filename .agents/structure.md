# Project Structure

npm workspace, one published package per folder under `packages/`. The private root (`@repoly/root`) holds only tooling.

## Packages

| Package | Folder | Responsibility |
|---|---|---|
| `repoly` | `packages/core` | The contract: the repository interface, result types, errors and the attribute value codec. No database dependency. |
| `@repoly/typeorm` | `packages/typeorm` | The TypeORM implementation: repository base class, transactions with row locks, attribute store. |
| `@repoly/memory` | `packages/memory` | An in-memory implementation of the contract, for running without a database: in tests (as the fake), a prototype, or data that may end with the process. |
| `@repoly/drizzle` | `packages/drizzle` | The Drizzle implementation, on postgres only and without an attribute store. Its peer range starts at a release candidate of Drizzle v1. |
| `@repoly/test-kit` | `packages/test-kit` | The contract suite, as vitest specs. It has no specs of its own: the implementations run it. |

A `@repoly/provisioning` package (declarative seeding over the contract) may follow once its generic part is clear; it would depend on `repoly` only.

The contract is published as plain `repoly`, its folder and release component stay `core`: the tags depend on it.

## Dependency Layers

```
Layer 0:  core
Layer 1:  typeorm → core
          memory  → core
          drizzle → core
          test-kit → core
```

- **`core` imports no database library and no driver.** Anything that needs TypeORM belongs in `typeorm`; `memory` and future implementations must build on `core` alone.
- **`test-kit` depends on no implementation**, which all have it as a dev dependency: nx would see a cycle.
- **No package imports from `@authup/*` or another consumer.** A consumer-specific concept enters as an option or a subclass hook.
- Internal dependencies are declared in each package's `package.json`; nx orders builds from those declarations, so an undeclared `repoly` or `@repoly/*` import builds in the wrong order.

## Package Layout

Every package has the same shape:

```
packages/<name>/
├── src/index.ts           # the package entry; everything public is re-exported here
├── test/unit/             # specs (*.spec.ts)
├── test/vitest.config.ts  # passed with --config by the npm scripts
├── tsconfig.json          # editor, lint and build:types with test/ (extends the root, which maps the package names to source)
├── tsconfig.build.json    # build:types, src only
├── tsdown.config.ts       # build:js: ESM + .d.mts + sourcemaps into dist/
├── assets/logo.svg        # copy of .github/assets/logo-<name>.svg, change both
├── README.md, LICENSE
└── package.json
```

- **ESM only.** `exports` has `types` and `import` conditions for `.`, and `./package.json`; only `dist/` and `assets/` are published. The README loads its logo by relative path, which npm resolves through `repository.directory`.
- `build` is `build:types` (type check of `src/` against the built packages, then of `src/` and `test/` through the path mapping) followed by `build:js` (tsdown, which emits the declarations).
- The root `tsconfig.json` maps `repoly` and every `@repoly/*` name to its `src/index.ts`, so the editor and type check see source; a new package needs its entry there.

## Root Files

| File | Purpose |
|---|---|
| `nx.json` | Task graph and cache (`build`, `test` depend on `^build`) |
| `tsconfig.build.json` | Shared compiler options (decorators on, for TypeORM entities) |
| `eslint.config.js` | `@tada5hi/eslint-config`, ignores `dist` and `.d.ts` |
| `release-please-config.json`, `.release-please-manifest.json` | One release component per package |
| `.github/assets/` | Logo (one variant per package) and README diagrams; the READMEs of published packages pin the diagrams to a commit, so change the hash there after changing one |
| `.github/workflows/` | `main.yml` (CI), `release.yml` (release-please + publish) |
