<div align="center">

<img src="./assets/logo.svg" alt="@repoly/drizzle logo: a violet chameleon on a branch in light rain" width="128" height="128" />

<h1>@repoly/drizzle</h1>

[![npm version](https://img.shields.io/npm/v/@repoly/drizzle)](https://www.npmjs.com/package/@repoly/drizzle)
[![CI](https://github.com/tada5hi/repoly/actions/workflows/main.yml/badge.svg)](https://github.com/tada5hi/repoly/actions/workflows/main.yml)

**A Drizzle implementation of the repoly repository contract, on postgres.**

Describe a table once and get conflicts, row locks and list queries from it. It passes the same<br>
contract suite as [@repoly/typeorm](https://github.com/tada5hi/repoly/tree/master/packages/typeorm) and [@repoly/memory](https://github.com/tada5hi/repoly/tree/master/packages/memory).

[Why](#why-repolydrizzle) · [Installation](#installation) · [Usage](#usage) · [Options](#options) · [Transactions](#transactions) · [Limits](#limits) · [API](#api)

</div>

---

> [!IMPORTANT]
> It needs Drizzle v1, which is a release candidate so far: a new one can break this package. It runs on postgres only, see [Limits](#limits).

## Why @repoly/drizzle?

A service written against the contract of [repoly](https://github.com/tada5hi/repoly/tree/master/packages/core) does not know which ORM stores its rows. This package runs it on Drizzle, and adds what each service would write itself:

| Concern | Drizzle in each service | @repoly/drizzle |
|---|---|---|
| **Create versus update** | Choose between `insert`, `update` and `onConflictDoUpdate` per call | `insert` never overwrites, `save` inserts or updates by primary key |
| **Unique violations** | A `DrizzleQueryError` around the error of the driver | `EntityConflictError`, with that error as `cause` |
| **Foreign key violations** | A `DrizzleQueryError` around the error of the driver | `EntityRelationError`, with that error as `cause`, for a write that refers to nothing and a removal of a row that is still referred to |
| **Locked reads** | The select builder, as a relational query takes no lock | `transaction(fn, { lock: 'write' })`, with the same conditions as every other read |
| **A caught failure in a transaction** | The commit becomes a rollback, and nothing reports it | `transaction` rejects, with the database error as `cause` |
| **Lists for an API** | Translate fields, filters, sorts and pagination by hand | `findMany` applies a decoded [rapiq](https://github.com/tada5hi/rapiq) query |

## Installation

```bash
npm install @repoly/drizzle repoly drizzle-orm@rc --save
```

ESM only, Node.js 24 or later. `drizzle-orm` (`^1.0.0-rc.5`) is a peer dependency: the package needs the relations of Drizzle v1, and the tag `latest` is still a version before it. The specs run on `1.0.0-rc.6`. Add the driver of your database, e.g. `pg`.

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

The methods and their semantics are those of the [contract in repoly](https://github.com/tada5hi/repoly/tree/master/packages/core#the-contract).

What TypeORM keeps in its entity metadata is read from the table definition and the relations:

| Fact | Source |
|---|---|
| **Primary key** | `primaryKey()` of a column or of the table, single or composite |
| **Unique keys** of `checkUniqueness` | `unique()` and `uniqueIndex()`. An index on an expression or on a part of the rows is left to the write, which reports it as a conflict. |
| **References** of `validateRelations` | A to-one relation whose columns have a foreign key, or point at the primary key of the other table. A Drizzle relation does not say which side holds the reference. |
| **Store generated values** | `$onUpdate` columns are renewed by every `save` that writes another column, whatever the entity carries, and by an `updateById` whose patch does not name them. A `generatedAlwaysAs` column is never written: `save` skips it, `updateById` refuses it with a `TypeError`. |
| **Properties** of the patch of `updateById` | The columns of the table, by their property name, without the primary one. A value is data: an `sql` expression, a column or another object of Drizzle throws a `TypeError`, Drizzle would run it in the statement. |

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
- **`load` of `updateById` and `removeById` changes nothing.** The repository has no hook, Drizzle has no subscriber, and `save` and `remove` do nothing for an entity that a write by id leaves out. So both values run the same single `UPDATE` or `DELETE`, and no row is read. An override of `save` or `remove` in a subclass is not run by them.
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
