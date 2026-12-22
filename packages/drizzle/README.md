<div align="center">

<img src="../../.github/assets/logo-drizzle.svg" alt="@repoly/drizzle logo: a violet chameleon on a branch in light rain" width="128" height="128" />

<h1>@repoly/drizzle</h1>

[![CI](https://github.com/tada5hi/repoly/actions/workflows/main.yml/badge.svg)](https://github.com/tada5hi/repoly/actions/workflows/main.yml)

**A Drizzle implementation of the repoly repository contract, on postgres.**

It keeps the contract honest: the same contract suite as for<br>
[@repoly/typeorm](https://github.com/tada5hi/repoly/tree/master/packages/typeorm) and [@repoly/memory](https://github.com/tada5hi/repoly/tree/master/packages/memory) runs on a second ORM.

[Why](#why-repolydrizzle) · [Installation](#installation) · [Usage](#usage) · [Options](#options) · [Transactions](#transactions) · [Limits](#limits) · [API](#api)

</div>

---

> [!IMPORTANT]
> This package is private and not published to npm. It is a proof of the contract, not a supported way to run repoly on Drizzle.

## Why @repoly/drizzle?

A contract with one database implementation tends to describe that implementation. An assumption of TypeORM in [@repoly/core](https://github.com/tada5hi/repoly/tree/master/packages/core) fails a spec here, before a consumer depends on it.

It also shows what the contract adds to Drizzle:

| Concern | Drizzle in each service | @repoly/drizzle |
|---|---|---|
| **Create versus update** | Choose between `insert`, `update` and `onConflictDoUpdate` per call | `insert` never overwrites, `save` inserts or updates by primary key |
| **Unique violations** | A `DrizzleQueryError` around the error of the driver | `EntityConflictError`, with that error as `cause` |
| **Locked reads** | The select builder, as a relational query takes no lock | `transaction(fn, { lock: 'write' })`, with the same conditions as every other read |
| **A caught failure in a transaction** | The commit becomes a rollback, and nothing reports it | `transaction` rejects, with the database error as `cause` |
| **Lists for an API** | Translate fields, filters, sorts and pagination by hand | `findMany` applies a decoded [rapiq](https://github.com/tada5hi/rapiq) query |

## Installation

There is nothing to install from npm. In this repository, `npm ci` links the package into the workspace.

It is ESM only and needs Node.js 24 or later. `drizzle-orm` is a peer dependency, pinned to `1.0.0-rc.5`: the package needs the relations of Drizzle v1.

## Usage

```typescript
import { DrizzleEntityRepository } from '@repoly/drizzle';
import { defineRelations } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/node-postgres';
import { pgTable, text, unique, uuid } from 'drizzle-orm/pg-core';
import { Pool } from 'pg';

const articles = pgTable('articles', {
    id: uuid('id').primaryKey().defaultRandom(),
    name: text('name').notNull(),
    tenantId: text('tenant_id'),
}, (table) => [unique().on(table.name, table.tenantId)]);

const db = drizzle({
    client: new Pool({ connectionString: process.env.DATABASE_URL }),
    relations: defineRelations({ articles }),
});

const repository = new DrizzleEntityRepository<typeof articles.$inferSelect>(db, {
    table: 'articles',
    entity: 'article',
    scopeProperties: ['tenantId'],
});

const article = await repository.insert(repository.create({ name: 'intro', tenantId: 'a' }));

await repository.save(repository.merge(article, { name: 'preface' }));
await repository.findOneByName('preface', { scope: { tenantId: 'a' } });

const { data, meta } = await repository.findMany({
    filters: { tenantId: 'a' },
    sorts: ['-name'],
    pagination: { limit: 25 },
});
```

The methods and their semantics are those of the [contract in @repoly/core](https://github.com/tada5hi/repoly/tree/master/packages/core#the-contract).

What TypeORM keeps in its entity metadata is read from the table definition and the relations:

| Fact | Source |
|---|---|
| **Primary key** | `primaryKey()` of a column or of the table, single or composite |
| **Unique keys** of `checkUniqueness` | `unique()` and `uniqueIndex()`. An index on an expression or on a part of the rows is left to the write, which reports it as a conflict. |
| **References** of `validateRelations` | A to-one relation whose columns have a foreign key, or point at the primary key of the other table. A Drizzle relation does not say which side holds the reference. |
| **Store generated values** | `$onUpdate` columns are renewed by every `save` that writes another column, whatever the entity carries. A `generatedAlwaysAs` column is never written. |

## Options

| Option | Type | Default | Description |
|---|---|---|---|
| `table` | `string` | required | The key of the table in `defineRelations`, as in `db.query.<table>`. An unknown one throws a `TypeError`. |
| `entity` | `string` | required | The word for the entity in the message of a conflict. |
| `nameProperty` | `string \| false` | `'name'`, or `false` without such a column | The property a lookup by name matches. `false`: the entity has no name. |
| `scopeProperties` | `string[]` | `[]` | The properties the `scope` of a lookup by name may hold. Any other one throws a `TypeError`. |
| `isId` | `(value: string) => boolean` | `isUUID` | Whether a value can be one of the single primary property. A read that requires any other string finds nothing, without a query. A composite key is not checked. |
| `lock` | `EntityRepositoryLockMode` | `'none'` | Set by `transaction` on the repository it hands the callback. Do not pass it yourself. |

## Transactions

- `write` locks the row with `FOR UPDATE`, `write-non-key` with `FOR NO KEY UPDATE`. Only `findOneBy` and `findOneById` lock.
- A nested call joins the open transaction. With `join: false` it runs in a savepoint.
- A failed statement aborts the transaction on postgres. When the callback catches the error and returns, `transaction` rejects and nothing is stored.
- `checkUniqueness` and `validateRelations` see what the transaction has written.
- The callback gets a new instance, built with `new Constructor(db, options)`. **Override `withDatabase` in a subclass with another constructor**, and pass on the `lock`: without it the reads take none.

## Limits

- **Postgres only.** Constraints, row locks and error codes are read the postgres way.
- **No attribute store, no key resolvers, no hooks.** Those are features of `@repoly/typeorm`, not of the contract.
- **A relation object is not written.** `create({ group: { id } })` stores no reference: set `groupId`.
- **Entities are plain objects**, not instances of a class.

## Running the specs

`npm run test` uses [PGlite](https://pglite.dev), postgres in the process with one connection. The specs of the row locks need a server. **They drop the tables of the specs in the database they run on.** From the root of the repository, after `npm run build`:

```bash
docker run -d --rm --name repoly-pg -e POSTGRES_PASSWORD=start123 -e POSTGRES_DB=app -p 55432:5432 postgres:17

npm run test -w packages/drizzle
DB_PORT=55432 npm run test:postgres -w packages/drizzle
```

## API

| Export | Kind | Purpose |
|---|---|---|
| `DrizzleEntityRepository` | class | The repository, also as a base class. |
| `DrizzleEntityRepositoryOptions` | type | See [Options](#options). |
| `DrizzleDatabase` | type | The database or transaction the constructor takes. |
| `TableDescription`, `TableReference` | types | What is read from a table definition. |

## License

Made with 💚

Published under [MIT License](https://github.com/tada5hi/repoly/blob/master/LICENSE).
