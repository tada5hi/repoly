# Conventions

## Tooling

| Tool | Purpose |
|---|---|
| npm workspaces + nx | Install, task graph, cache |
| tsdown | Per-package bundle: ESM, `.d.mts`, sourcemaps |
| TypeScript | Type check only (`noEmit`); base from `@tada5hi/tsconfig` |
| ESLint | `@tada5hi/eslint-config` (flat), including the agent-doc checks |
| Vitest | Tests and v8 coverage (see [testing](testing.md)) |
| commitlint | `@tada5hi/commitlint-config` |
| release-please | Versions, changelogs and tags per package |
| Dependabot | Daily npm and GitHub Actions updates (`fix` for prod deps, `build` for dev deps) |

Change the shared `@tada5hi/*` config rather than adding a local override, unless the deviation is specific to repoly.

## Workflow

- After a change, run `npm run build` and `npm run lint`, plus the tests of every package the change reaches (a change in `core` reaches every package).
- Never edit `dist/`, `CHANGELOG.md`, `.release-please-manifest.json` or a package `version`; release-please owns them.
- Before writing a generic helper (locking, unique-violation detection, deep merge, object checks), check the user's package list (`tada5hi/awesome`, read by the `package-list-query` skill). typeorm-extension, rapiq, smob and ebec cover most of what a repository needs.

## Code Style

- **ESM only**, 4-space indentation (`.editorconfig`), LF, single quotes, semicolons (all enforced by the shared config).
- `moduleResolution: bundler`: relative imports carry no file extension.
- **Property, key, column**: a *property* is one field of an entity, and an option that takes field names is named after it (`primaryProperties`, `uniqueProperties`). A *key* is what identifies a row (primary key, unique key) or an entry of the attribute store. *Column* is for database code only, never for an option or for `core`.

## File Organization

- **A module is a folder.** Once a concept has more than one kind of content it gets `src/<concept>/` with, as needed: `module.ts` (implementation), `types.ts` (every exported type), `helpers.ts`, `constants.ts`, `index.ts` (barrel).
- **One class per file.** Errors: `errors/base.ts` holds the base class, every other error has its own file named after its concept without an `-error` suffix (`conflict.ts` holds `EntityConflictError`); codes live in `errors/constants.ts`.
- **Barrels only re-export their own folder.** `src/index.ts` composes the folder barrels; inside a package, import the file you need, not `src/index.ts`.

## Dependency Classification

- **`peerDependencies`**: what the consumer owns and configures, where a second copy is a bug: `typeorm` in `@repoly/typeorm` (the consumer's `DataSource` and entity metadata must be the one repoly sees), `drizzle-orm` in `@repoly/drizzle`.
- **`dependencies`**: stateless leaves the package uses itself, and internal packages (`repoly`, `@repoly/*`) (never peers).
- **`import type` is not automatically a devDependency**: a type re-exposed in a public `.d.ts` must resolve for consumers.

## Commit Convention

```
<type>(<scope>): <description>
```

- `fix:` patch, `feat:` minor, `!` or `BREAKING CHANGE:` minor before 1.0 (`bump-minor-pre-major`), major after.
- `build`, `chore`, `ci`, `docs`, `refactor`, `style`, `test`: no release.
- Use the package as scope when a commit touches one package (`feat(typeorm): ...`).
- No commit hook is committed (`.husky/` holds only husky's generated `_/`), so the format is the author's responsibility.

## Release Process

`.github/workflows/release.yml` on every push to `master`: release-please opens or updates one release PR covering every changed package (one component per package, `node-workspace` plugin bumps internal dependents). Merging it tags each released package and publishes it through `tada5hi/monoship`. Releases are never cut by hand.

## CI/CD

- `.github/workflows/main.yml`: on pushes and pull requests to `develop`, `master`, `next`, `beta`, `alpha`: install, build, then lint and test in parallel.
- Both workflows reuse the composite actions in `.github/actions/` (`install`, `build`); change caching or the Node setup there.
