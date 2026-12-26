# Testing

## Setup

- **Runner**: vitest, one config per package at `packages/<name>/test/vitest.config.ts`. Vitest does not find a config under `test/` by itself; the npm scripts pass `--config`.
- **Location**: `packages/<name>/test/unit/**/*.{test,spec}.ts`. A file outside that glob never runs.
- No database or container is needed for `core` and `memory`. The `drizzle` specs run on PGlite (postgres in the process, one connection), or on a server with `DB_TYPE=postgres`. The `typeorm` specs run on better-sqlite3 in memory; `DB_TYPE`, `DB_HOST`, `DB_PORT`, `DB_USERNAME`, `DB_PASSWORD` and `DB_DATABASE` select another database (`packages/typeorm/test/data-source.ts`). Its schema is dropped, and its spec files run one after another.

## Running Tests

```bash
npm run test                                   # every package, through nx
npm run test -w packages/typeorm               # one package
npm run test -w packages/core -- test/unit/attribute.spec.ts   # one file
npm run test:coverage -w packages/core         # v8 coverage over src/
```

The lock and rollback specs of `typeorm` and the lock specs of `drizzle` run on a server only. The scripts set every `DB_*` variable except `DB_PORT` (default: the port of the database); CI runs both. They also set a `TZ` that is not UTC: in UTC a date bound in the wrong zone goes unnoticed.

```bash
docker run -d --rm --name repoly-pg -e POSTGRES_PASSWORD=start123 -e POSTGRES_DB=app -p 55432:5432 postgres:17
docker run -d --rm --name repoly-mysql -e MYSQL_ROOT_PASSWORD=start123 -e MYSQL_DATABASE=app -p 53306:3306 mysql:8.4
DB_PORT=55432 npm run test:postgres -w packages/typeorm
DB_PORT=53306 npm run test:mysql -w packages/typeorm
DB_PORT=55432 npm run test:postgres -w packages/drizzle
```

## Philosophy

- Assert the contract, not what the implementation happens to do; a failing spec may be a real bug.
- **Fakes over mocks.** `@repoly/memory` is the fake of the repository contract. Consumers and repoly's own specs use it instead of `vi.fn()` / `vi.mock()`.
- **One contract suite, every implementation.** Behaviour the contract promises (save versus insert, conflicts, not-found, transactions) is specified once and run against `memory`, `typeorm` and `drizzle`, so the fake cannot drift from the real implementation. The suite is `@repoly/test-kit` (one definition for the behaviour, one for keys that are composite or not named `id`). The specs run its build: `npm run build -w packages/test-kit` after a change, or go through nx. A new promise in it can fail the suite of a consumer: release it as a feature.
- **A statement of `packages/memory/src/repository` is synchronous and runs again after it waited for a lock** (`IMemoryRows.execute`, #45): it changes nothing but the rows, and sets what it generated on the argument in `complete`. An `await` in it would let another transaction in between a check and its write.
- Behaviour that differs per database (row locks, unique-violation codes) must be tested on that database; a green sqlite run proves nothing about postgres or mysql locking.
