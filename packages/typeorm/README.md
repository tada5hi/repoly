<div align="center">

<img src="./assets/logo.svg" alt="@repoly/typeorm logo: a green chameleon" width="128" height="128" />

<h1>@repoly/typeorm</h1>

[![npm version](https://img.shields.io/npm/v/@repoly/typeorm)](https://www.npmjs.com/package/@repoly/typeorm)
[![CI](https://github.com/tada5hi/repoly/actions/workflows/main.yml/badge.svg)](https://github.com/tada5hi/repoly/actions/workflows/main.yml)

**A TypeORM implementation of the repoly repository contract, with transactions and attribute stores.**

Extend one base class per entity: conflicts, row locks, list queries<br>
and key-value attributes behave the same for each of them.

[Why](#why-repolytypeorm) · [Installation](#installation) · [Usage](#usage) · [Options](#options) · [Hooks](#hooks) · [Transactions](#transactions) · [Attribute store](#attribute-store) · [API](#api)

</div>

---

**Table of Contents**
- [Why @repoly/typeorm?](#why-repolytypeorm)
- [Installation](#installation)
- [Usage](#usage)
- [Options](#options)
- [Hooks](#hooks)
- [Checks before a write](#checks-before-a-write)
- [Transactions](#transactions)
  - [Locks](#locks)
  - [Failures](#failures)
  - [A transaction opened elsewhere](#a-transaction-opened-elsewhere)
  - [Repositories with dependencies](#repositories-with-dependencies)
- [Attribute store](#attribute-store)
  - [Define a store](#define-a-store)
  - [Store options](#store-options)
  - [Write](#write)
  - [Read](#read)
  - [Query and filter](#query-and-filter)
  - [Attribute repository](#attribute-repository)
- [Databases](#databases)
- [Running the specs on postgres and mysql](#running-the-specs-on-postgres-and-mysql)
- [API](#api)

## Why @repoly/typeorm?

The repository of TypeORM covers single statements. What an application needs around them (conflicts, locks, list queries, free-form attributes) ends up written again for each entity.

| Concern | `Repository` of TypeORM | @repoly/typeorm |
|---|---|---|
| **Create versus update** | `save` updates a row whose primary key is already stored | `insert` refuses it with a conflict, `save` updates it |
| **Saving a partial entity twice** | `save` sets the nullable columns it did not carry to `null` on the entity, and the next `save` stores them | They stay absent, so the second save erases nothing |
| **Unique violations** | A driver error, different per database | `EntityConflictError`, with the driver error as `cause` |
| **Foreign key violations** | A driver error, different per database | `EntityRelationError`, with the driver error as `cause` |
| **Locked reads** | Choose a lock mode per database, and avoid joins under it | `transaction(fn, { lock: 'write' })`, eager relations are loaded apart |
| **A caught failure on postgres** | The commit becomes a rollback, and nothing reports it | `transaction` rejects, with the database error as `cause` |
| **Lists for an API** | Translate fields, filters, sorts and pagination by hand | `findMany` applies a decoded [rapiq](https://github.com/tada5hi/rapiq) query |
| **Free-form attributes** | A side table joined and written by hand | An [attribute store](#attribute-store), written in one transaction with the entity |

On better-sqlite3 there are no row locks, and transactions that run in parallel are not kept apart, see [Databases](#databases).

## Installation

```bash
npm install @repoly/typeorm repoly typeorm --save
```

ESM only, Node.js 24 or later. `typeorm` (`^1.1.4`) is a peer dependency: repoly has to see the `DataSource` and the entity metadata of your application. Add the driver of your database, and `@rapiq/core` when you define query schemas.

## Usage

```typescript
import { defineQuery, defineSchema } from '@rapiq/core';
import { TypeormEntityRepository } from '@repoly/typeorm';
import type { DataSource, Repository } from 'typeorm';
import { Column, Entity, PrimaryGeneratedColumn, Unique } from 'typeorm';

@Entity({ name: 'articles' })
@Unique(['name', 'tenantId'])
class Article {
    @PrimaryGeneratedColumn('uuid')
    id!: string;

    @Column({ type: 'varchar', length: 128 })
    name!: string;

    @Column({ type: 'varchar', length: 128, nullable: true })
    tenantId!: string | null;

    @Column({ type: 'int', default: 0 })
    views!: number;
}

class ArticleRepository extends TypeormEntityRepository<Article> {
    constructor(repository: Repository<Article>) {
        super(repository, {
            alias: 'article',
            target: Article,
            entity: 'article',
            scopeProperties: ['tenantId'],
            requiredProperties: ['id'],
            query: { schema: defineSchema<Article>({ name: 'article' }) },
        });
    }
}

declare const dataSource: DataSource;

const articles = new ArticleRepository(dataSource.getRepository(Article));

const article = await articles.insert(articles.create({ name: 'intro', tenantId: 'a' }));

await articles.findOneByName('intro', { scope: { tenantId: 'a' } });

const { data, meta } = await articles.findMany(defineQuery<Article>({
    fields: ['name'],
    filters: { tenantId: 'a' },
    sorts: ['-name'],
    pagination: { limit: 25 },
}));
```

The methods and their semantics (`save` versus `insert`, `null` for a missing row, conflicts) are those of the [contract in repoly](https://github.com/tada5hi/repoly/tree/master/packages/core#the-contract).

The primary key comes from the entity metadata, whatever its columns are named. `findOneById` requires a single primary property and throws a `TypeError` without one. With a composite key, `findOneByIdOrName` and `findOneWithQuery` look up the name only: read a row with `findOneBy({ accountId, roleId })`.

`findMany` takes a decoded [rapiq](https://github.com/tada5hi/rapiq) query, or the input `defineQuery` builds one from. Decode a request with a schema first: its allow-lists and defaults apply when the query is decoded, not in the repository.

The one bound the repository keeps itself is the `maxLimit` of `options.query.schema`, for every query of `findMany`, decoded or built in code: a query without a limit (`undefined` or `null`) is paged at `maxLimit` (`meta.limit` says so), and a higher limit, or one that is no positive integer (`0`, `-1`, `1.5`, `'10'`), throws `EntityValidationError` before anything is read. Without a schema, or without a `maxLimit` in it, a list is not bounded. A schema given by name has to be in `options.query.registry`: one that is not found throws a `TypeError`. `findOneWithQuery` reads one row and is not concerned.

`findOneBy` and `findManyBy` take a record or a built condition, see [conditions in repoly](https://github.com/tada5hi/repoly/tree/master/packages/core#conditions):

```typescript
import { and, eq, gt, or } from '@rapiq/core';

await articles.findManyBy({ tenantId: 'a', name: ['intro', 'summary'] });
await articles.findManyBy(and(gt('views', 10), or(eq('tenantId', 'a'), eq('tenantId', null))));
```

- **The fields are the columns of the entity and of its relations.** Any other one throws the `EntityPropertyNotFoundError` of TypeORM. The `query` options take no part, so a key of the [attribute store](#attribute-store) is no field here: filter by it with `findMany`.
- A condition on a relation joins it without loading it. In a transaction with a `lock`, `findOneBy` throws a `TypeError` for one: a locking read must not join. On better-sqlite3 `transaction` takes no lock, so the same condition is joined there: run such code on your server too.
- A malformed uuid on a uuid column throws the `AdapterError` of rapiq (`keyValueInvalid`) before the query, on every database. The primary key required to equal one matches nothing instead.
- **`findMany` compares some values differently**, since rapiq binds them there:

  | Value | `findOneBy`, `findManyBy` | `findMany` |
  |---|---|---|
  | Text | by the collation of the column | without regard to case, unless `query.caseSensitive` lists the path |
  | `Date` in a column without a time zone | as the driver writes one of an entity | by its UTC digits, which are the stored ones only when the process runs in UTC |
  | Column with a `transformer` | in the form it stores | as given, untransformed |
  | uuid | as given | in lower case, which misses an upper case one on better-sqlite3 |

- A binary value needs `eq('hash', buffer)`: in a record it reads as an object of fields.

### Update by id

`updateById(id, patch)` answers whether a row has the id, and never inserts one:

```typescript
const found = await articles.updateById(id, { views: 10 });
const quick = await articles.updateById(id, { views: 10 }, { load: false });
```

- **By default the row is read and written as `save` writes it**, in one transaction (an open one is joined) on the instance of `withManager`: the read takes a write lock where the driver has row locks, the patch is set on the entity, and `saveRow` stores it through `persist`. So an override of `saveRow` and the [attribute store](#attribute-store) run, and a subscriber of TypeORM gets the entity and the stored one (`databaseEntity`). TypeORM writes what changed: a patch that changes no value runs no `UPDATE` and sets no update date and no version. A class `withManager` can not build throws a `TypeError`.
- **`{ load: false }` runs one `UPDATE`** through `persist`, on the manager of the repository (so inside its transaction, when it is bound to one), without a read: `saveRow` is not called, and a subscriber of TypeORM gets the event without an entity. An update date is set and a version column counted up, as by every update of TypeORM.
- **It never inserts.** The lock keeps the row between the read and the write. On better-sqlite3, which has no row locks, and for a row the transaction itself removes in between, the insert of the entity that was read is refused before its statement. The `UPDATE` of `load: false` then writes the patch and answers whether the row is there: `false` for one that is gone, `true` for one TypeORM did not find because its plain read answers from a snapshot (mysql, a row another transaction stored after the first plain read of the open one). For that row `saveRow` stored nothing, and a subscriber gets the event without an entity. An override of `saveRow` that hands TypeORM a copy of the entity is not covered by that.

- **The patch takes the columns of the entity itself.** The primary column, a relation, a column of an embedded object, a key of the [attribute store](#attribute-store), a column declared with `update: false` and a column TypeORM writes itself (create, update and delete date, version) throw a `TypeError` before the statement. So does a function as a value, which TypeORM would run as an SQL expression, and an id that is no string. Set a reference by its column (`groupId`).
- **A soft-deleted row is not updated.** For an entity with a delete date column the statement matches a row without a delete date only, as the reads do: the answer is `false`.
- **On mysql a missed id costs a second statement with `load: false`.** A driver without its `FOUND_ROWS` flag counts the rows an update changed, not the ones it matched, and TypeORM hands on nothing else of its answer: when no row is reported there, a read answers whether the row exists.
- A [`TypeormAttributeRepository`](#attribute-repository) writes the patch through its `save`, which encodes and checks the value under the lock of the parent, and refuses `load: false` with a `TypeError`.

### Remove by id

`removeById(id)` answers whether it deleted a row:

```typescript
const removed = await articles.removeById(id);
const quick = await articles.removeById(id, { load: false });
```

- **By default the row is read and removed as `remove` removes it**, in one transaction (an open one is joined) on the instance of `withManager`: the read takes a write lock where the driver has row locks, `beforeRemove` runs for the entity, and TypeORM removes that entity, so its subscribers get the entity and the stored one (`databaseEntity`). A class `withManager` can not build throws a `TypeError`.
- **`{ load: false }` runs one `DELETE`** through `persist`, on the manager of the repository, without a read: `beforeRemove` does not run, and a subscriber of TypeORM gets the event without an entity.
- **Of several callers for one id, one gets `true`** and runs the hook: the others wait for the lock and find no row. On better-sqlite3 the callers of `removeById` on one data source wait for each other in the process instead. A `remove(entity)` or a `load: false` that deletes the row there between the read and the removal is not noticed: both report the removal, and the hook has run.
- **What depends on the row is left to the database**, as by `remove`: a foreign key with `onDelete: 'CASCADE'` takes the dependent rows along (the rows of an [attribute store](#attribute-store) go with their parent this way, nothing in the repository deletes them), and a row that is still referred to without such a rule throws `EntityRelationError`.
- **A soft-deleted row is deleted like any other**, and answers `true`, with and without the read: the statement is a `DELETE`, as the one of `remove`, and neither sets a delete date. The hook and the subscribers get such a row too.
- An id that is no string throws a `TypeError` before the statement.
- A [`TypeormAttributeRepository`](#attribute-repository) removes custom rows only: the id of an internal row answers `false`.

### Upsert

`upsert(entity, { by })` and `upsertMany(entities, { by, chunkSize })` replace the row of a key, or insert:

```typescript
await articles.upsert(articles.create({ name: 'intro', tenantId: 'a' }), { by: ['name', 'tenantId'] });
```

- **A key is the primary key, a unique constraint or a unique index of the entity metadata**, without the partial ones (`where`).
- **On postgres and cockroachdb it is one `INSERT ... ON CONFLICT ... DO UPDATE ... RETURNING`** per chunk. A subscriber of TypeORM gets an insert event for each entity, also for a replaced one.
- **Otherwise the row is read by its key and written by `saveRow` or `insertRow`**, one entity after another in a transaction: on every other database (the statement of mysql matches any unique key, and would replace the row of another one), and on postgres with an attribute store, a version column a column an insert leaves out (`insert: false`), a required column with `update: false` the entity leaves out, or an override of one of the two methods. A row a concurrent writer inserts meanwhile is replaced as well. Inside a transaction of your own on mysql, two that both insert one key often end in an `EntityDeadlockError`: run them again.
- **A property of the key the entity leaves out counts as its default.** Pass it yourself when that default is an SQL expression (`default: () => '...'`): only the one statement of postgres knows its value.
- `by` takes properties that hold a value. For a key over a relation, declare its reference property (`groupId`).
- `@AfterLoad` does not run for the answer of the one statement.
- A replaced row keeps its create date and every column declared with `update: false`. A soft-deleted row is back, unless the entity carries a delete date. An [attribute store](#attribute-store) is written as by `save`: an attribute the entity leaves out stays.
- A [`TypeormAttributeRepository`](#attribute-repository) refuses it with a `TypeError`: write the attribute through the repository of the parent.

### Remove by condition

`removeManyBy(where, { load })` runs one `DELETE` and answers how many rows it deleted. With an override of [`beforeRemove`](#hooks) the matching rows are read with a write lock, handed to the hook and removed in one transaction; `{ load: false }` keeps the one `DELETE` without the hook. A soft-deleted row is not matched, as by `findManyBy`. A condition on a relation throws a `TypeError`: a `DELETE` has no join. A subscriber of TypeORM gets the event of the one `DELETE` without an entity.

## Options

| Option | Type | Default | Description |
|---|---|---|---|
| `alias` | `string` | required | The query builder alias of the entity. |
| `target` | `EntityTarget` | required | The entity class, for the join column and uniqueness checks. |
| `entity` | `string` | required | The word for the entity in the message of a conflict: `The article already exists.` |
| `nameProperty` | `string \| false` | `'name'` | The property a lookup by name matches. `false`: the entity has no name, `findOneByName` answers `null`. That is also the default for an entity without a `name` column; a property you name yourself has to exist. |
| `scopeProperties` | `string[]` | `[]` | The properties the `scope` of a lookup by name may hold. Any other one throws a `TypeError`, so a typo can not widen a lookup. |
| `requiredProperties` | `string[]` | `[]` | Properties `findMany` and `findOneWithQuery` always select and leave on the row, whatever the query projects. |
| `query` | `TypeormQueryOptions` | none | The rapiq `schema`, schema `registry` and `keyResolvers` of the entity. `caseSensitive` lists the full paths (`name`, `references.refId`) whose text `findMany` and `findOneWithQuery` compare by the collation of the column instead of through `lower()`, so that a plain index of it serves the filter; `true` stands for every path. |
| `attributes` | `AttributeStore` | none | The [attribute store](#attribute-store) of the entity. |
| `isId` | `(value: string) => boolean` | `isUUID` | Whether a value can be one of the single primary property. Any other string answers `null` without a query, which postgres would refuse for a malformed uuid. A composite key is not checked. **Set it when your ids are no UUIDs.** |
| `lock` | `EntityRepositoryLockMode` | `'none'` | Set by `transaction`. Do not pass it yourself: a locking read outside of a transaction throws. A driver without row locks (better-sqlite3) takes none. |

`nameProperty` and `scopeProperties` name columns of the entity, not names of its [attribute store](#attribute-store).

**Put the primary properties into `requiredProperties`.** Without a required property, a projection that names only fields of a relation loses the row. Add the properties your permission checks read. A field condition of the query still hides its value.

A `scope` value of `undefined` (an owner that could not be resolved) answers `null` instead of an open lookup.

## Hooks

Protected methods to override or call in a subclass:

| Method | Kind | Purpose |
|---|---|---|
| `restrictQuery(qb)` | override | Narrow `findMany`, `findOneWithQuery` and the lookups by name to the rows the repository serves. Use a WHERE: a HAVING gives a wrong `total` in `findMany`, and breaks the single-row reads, which are not grouped. |
| `extendOne(entity)` | override | Complete a row of `findOneById`, `findOneByName`, `findOneByIdOrName` or `findOneWithQuery`. |
| `extendMany(entities)` | override | Complete the rows of `findMany`. |
| `beforeRemove(entity, manager)` | override | Runs before `remove`, `removeMany` and `removeById` remove a row (not for a `removeById` with `load: false`, which reads none), e.g. to remove the rows that depend on it, in one transaction with the removal. It runs on the instance of `withManager`: write through `this.repository` or `manager`, and keep no state on the instance. |
| `resolveLookupOptions(options?)` | override | Resolve the options of a lookup by name before its query is built, e.g. a key of your own into a `scope`. Async. Leave a scope value you could not resolve `undefined`: the lookup then answers `null`. |
| `withManager(manager, lock?)` | call, override | The repository on another manager, public: `transaction` hands it to its callback, and you call it to bind the repository to [a transaction opened elsewhere](#a-transaction-opened-elsewhere). Override it for [repositories with dependencies](#repositories-with-dependencies). |
| `persist(write)` | call | Run a write and answer what the database refuses with an error of the contract, see below. |
| `findOneWithQuery(idOrName, query?, { scope }?)` | call | A read by id or name that applies a decoded query (fields, relations, filters). Expose it under a name of your own. |
| `saveRow(entity)`, `insertRow(entity)` | override | The writes of `save` and `insert`, run by `persist`. `insertRow` gets a copy of what `insert` was handed, which it completes and answers. `saveMany` runs an overridden `saveRow` per entity. An override of `save` or `remove` itself is not run by `saveMany` or `removeMany`: override these as well. |
| `carryKeys(entity, data)`, `hydrateKeys(entity)` | override | Carry keys that are no columns through `create` and `merge`, and load them on a read by id or name. By default those of the attribute store. |
| `createNameQueryBuilder(name, { scope }?)` | call | The query builder of a lookup by name, `undefined` when it can match nothing. It runs neither `resolveLookupOptions` nor `restrictQuery`. |
| `createFiltersQueryBuilder(where, options?)` | call | The query builder of `findOneBy` and `findManyBy`, `undefined` when it can match nothing. `options` are the find options of TypeORM without `where`; with a `lock` in them a condition on a relation throws. It does not run `restrictQuery`. |
| `applyQuery(qb, query?)` | call | Apply a decoded query with the `query` options and the `requiredProperties` of the repository, for a list read of your own. Fetch with `fetchMany` or `fetchOne` and hand them the `complete` it answers. It does not keep the `maxLimit` of the schema: run the query through `boundQueryPagination` first. |
| `fetchOneWithQuery(qb, query?)` | call | The single-row counterpart: narrows the builder by `restrictQuery`, applies the query, and extends the row. |
| `complete(entity)` | call | Run `hydrateKeys` and `extendOne` on a row, or pass `null` on. |
| `isId` | call | The `isId` option, or its default. A getter: `this.isId(value)`. |
| `primaryProperties`, `primaryProperty` | call | The names of the primary properties, from the metadata of the entity, and the only one of them (`undefined` for a composite key). Getters. |

```typescript
import type { IQuery } from '@rapiq/core';
import type { SelectQueryBuilder } from 'typeorm';

class PublicArticleRepository extends ArticleRepository {
    async findOneByQuery(idOrName: string, query?: IQuery): Promise<Article | null> {
        return this.findOneWithQuery(idOrName, query);
    }

    async rename(from: string, to: string): Promise<void> {
        await this.persist(() => this.repository.update({ name: from }, { name: to }));
    }

    protected override restrictQuery(qb: SelectQueryBuilder<Article>): void {
        qb.andWhere('article.tenantId IS NULL');
    }

    protected override async extendOne(entity: Article): Promise<void> {
        entity.name = entity.name.trim();
    }

    protected override async extendMany(entities: Article[]): Promise<void> {
        for (const entity of entities) {
            await this.extendOne(entity);
        }
    }
}
```

- **Extension never runs on `findOneBy` and `findManyBy`.** Load an entity you want to write through them: a row of `findOneById` carries what the extension added, and a save would store it.
- **`restrictQuery` is no tenancy guard by itself.** It narrows the reads by a query or a name: `findMany`, `findOneWithQuery`, `findOneByName` and the name part of `findOneByIdOrName`. `findOneById`, `findOneBy` and `findManyBy` ignore it.
- **Every write you add goes through `persist`.** One that skips it surfaces the error of the driver. `persist` answers a unique violation with `EntityConflictError`, a foreign key violation with `EntityRelationError`, a value a column refuses (`null`, too long, a wrong type, a check) with `EntityValidationError`, and a deadlock with `EntityDeadlockError`. `relation` and `property` name what broke where the driver does: better-sqlite3 names no foreign key, postgres no column for a value that is too long or malformed. Each of these errors holds the one of the driver as `cause`, for your logs: `toJSON` and `JSON.stringify` leave it out, since its message can hold stored values.

## Checks before a write

`checkUniqueness` reads the unique keys from the entity metadata: the unique constraints (`@Unique`, `unique: true` of a column), and the unique indices (`@Index({ unique: true })`) only when the entity has no unique constraint. On mysql, which stores both as indices, it checks all of them. Declare every key the same way, or a violated index is reported by the write alone. `validateRelations(data)` looks up the entity behind each relation whose join columns `data` carries, sets it on `data` under the name of the relation, and throws `EntityRelationError` (an `EntityValidationError`) when it is missing. The `cause` is the `EntityRelationLookupError` of [typeorm-extension](https://github.com/tada5hi/typeorm-extension). A write the database refuses for a foreign key throws the same class with the driver error as `cause`: `save`, `insert` and `saveMany` for a reference to nothing (also when `validateRelations` passed and the row was deleted since), `remove` and `removeMany` for a row that is still referred to.

To change a reference after `validateRelations` attached its entity, use `merge(entity, { groupId })`, which drops the outdated object. With `entity.groupId = id` typeorm stores the reference of the attached object.

Inside a transaction both read on its connection, so they see what it has written and removed. Two things to know there:

- On postgres a malformed reference id (no uuid for a uuid column) fails the statement of `validateRelations` and aborts the transaction. Validate the shape of an id before.
- On mysql a transaction reads from the snapshot its first plain read took. A key another transaction committed since is reported by the write alone.

## Transactions

```typescript
import { EntityNotFoundError } from 'repoly';

const { id } = article;

await articles.transaction(async (repository) => {
    const entity = await repository.findOneBy({ id }); // locks the row
    if (!entity) {
        throw new EntityNotFoundError({ entity: 'article' });
    }

    await repository.save(repository.merge(entity, { views: entity.views + 1 }));
}, { lock: 'write' });
```

Use the repository the callback receives. The outer one reads and writes outside of the transaction.

A `transaction` call on that repository joins the open transaction by default, and takes its `lock` unless you name another one. `join: false` nests a savepoint instead, see [Failures](#failures).

For a write of several statements that needs no repository, `runInTransaction` of [typeorm-extension](https://github.com/tada5hi/typeorm-extension), exported here too, gives you the same joining, savepoints and failure check on an entity manager:

```typescript
import { runInTransaction } from '@repoly/typeorm';

await runInTransaction(dataSource.manager, async (manager) => {
    await manager.update(Article, { tenantId: 'a' }, { views: 0 });
    await manager.delete(Article, { tenantId: 'b' });
});
```

`{ join: false }` as the third argument nests a savepoint in an open transaction instead of joining it. Two more options of it:

- **`abortOnFailure: true`** rejects and rolls back after any failed statement, also when the callback caught the error, on every database. Without it a caught failure is handled as described in [Failures](#failures). For a failure you want to survive, nest a transaction with `join: false`.
- **`serialized: true`** opens a transaction on better-sqlite3, where `runInTransaction` throws otherwise, unlike `transaction`. It is your promise that nothing else runs on the data source meanwhile. Pass it to joined and nested calls of `runInTransaction` too. With `{ strict: false }` instead, none is opened there: the callback runs on the manager as it is, and a throw undoes nothing unless a transaction is open on the shared connection.

`abortOnFailure` belongs to the call that opens the transaction or the savepoint: a joined one can not change it. The callback also gets `{ abort }` as its second argument: `abort(error)` refuses further statements and rejects with a `DriverError` whose `cause` is `error`.

### Locks

| `lock` | postgres, cockroachdb | Other databases with row locks |
|---|---|---|
| `'none'` (default, in a nested call the lock of the outer one) | no lock | no lock |
| `'read'` | `FOR SHARE` | shared lock |
| `'write'` | `FOR UPDATE` | write lock |
| `'write-non-key'` | `FOR NO KEY UPDATE`: writers wait for each other, the insert of a row referencing the locked one does not | write lock, as `'write'` |

- **Only `findOneBy` and `findOneById` lock.** `findOneByName`, `findManyBy`, `findMany` and `findOneWithQuery` never do.
- **Make the locking read the first one of the transaction.** On mysql (REPEATABLE READ) a plain read before it fixes the snapshot later plain reads answer from.
- **On better-sqlite3 nothing locks.** `transaction` takes any `lock` there and reads without one, so one repository class serves both.

### Failures

- **On postgres a failed statement aborts the transaction**, a conflict of `save` or `insert` included. When the callback catches the error and returns, nothing is stored and `transaction` rejects at the commit with a `DriverError` of typeorm-extension, whose `cause` is the error of the failed statement. On mysql and mariadb a deadlock does the same, and every later statement of the callback is refused. This check covers transactions a repository or `runInTransaction` opened, not one you opened with TypeORM and joined.
- **A failure you want to survive belongs in a nested transaction** with `join: false`, which runs as a savepoint:

```typescript
import { isEntityConflictError } from 'repoly';

await articles.transaction(async (outer) => {
    await outer.insert(outer.create({ name: 'summary', tenantId: 'a' }));

    try {
        await outer.transaction(
            (inner) => inner.insert(inner.create({ name: 'intro', tenantId: 'b' })),
            { join: false },
        );
    } catch (e) {
        if (!isEntityConflictError(e)) {
            throw e;
        }
    }
});
```

- **Do not run nested transactions of one transaction in parallel**: their savepoints would overlap.
- **On better-sqlite3 serialize your transactions yourself.** The driver shares one connection, and a transaction covers everything that runs on it. `transaction` joins the one that is open on the connection, whoever opened it, and opens one otherwise; `join: false` nests a savepoint in the open one. So transactions that run in parallel share one commit and one rollback, the ones of the transaction that was opened first: a throw there undoes the writes of the others, and what a callback writes after that commit is stored by itself.
- **Every write has to settle before the callback ends.** Await writes one by one. `Promise.all` rejects at the first failure, and a write still running then can store its row after the rollback. For parallel writes use `Promise.allSettled` and throw after it.

### A transaction opened elsewhere

`transaction` covers one repository. To write the rows of several in one transaction, open it yourself with `runInTransaction` and bind each repository to its manager with `withManager(manager, lock?)`:

```typescript
import { runInTransaction } from '@repoly/typeorm';

await runInTransaction(dataSource, async (manager) => {
    const boundOrders = orders.withManager(manager);
    const boundItems = items.withManager(manager);

    const order = await boundOrders.insert(boundOrders.create({ name: 'a' }));
    await boundItems.insert(boundItems.create({ orderId: order.id }));
});
```

A throw undoes the writes of both. `lock` is the one of the options by default (`'none'`); pass `'read'`, `'write'` or `'write-non-key'` to lock the rows `findOneBy` and `findOneById` read.

- **`runInTransaction` checks for a [caught failure](#failures)**, as `transaction` of a repository does. `dataSource.transaction` of TypeORM and a runner of your own work too, but without the check: they report success for writes that were not stored.
- **On better-sqlite3 pass `{ serialized: true }`**, without which `runInTransaction` throws there. The connection is shared, so [serialize your transactions](#failures).

### Repositories with dependencies

By default `transaction` calls the constructor of your class with the TypeORM repository alone. Override `withManager` when it takes anything else, and build every repository it depends on from `manager` as well: one left on the old manager works outside of the transaction. Pass `lock` on through the options.

```typescript
import type { EntityRepositoryLockMode } from 'repoly';
import type { EntityManager } from 'typeorm';

class ArchiveRepository extends TypeormEntityRepository<Article> {
    constructor(
        repository: Repository<Article>,
        protected readonly articles: ArticleRepository,
        lock?: EntityRepositoryLockMode,
    ) {
        super(repository, {
            alias: 'archive',
            target: Article,
            entity: 'article',
            requiredProperties: ['id'],
            lock,
        });
    }

    override withManager(manager: EntityManager, lock: EntityRepositoryLockMode = this.options.lock ?? 'none'): this {
        return new ArchiveRepository(
            manager.withRepository(this.repository),
            new ArticleRepository(manager.getRepository(Article)),
            lock,
        ) as this;
    }
}
```

A constructor with more than one parameter and no override is refused with a `TypeError`, also when the others are optional (`lock?`). Only a parameter with a default value and a rest parameter are not noticed: inside the transaction the first has its default and the second is empty.

## Attribute store

An attribute store keeps key-value rows of an entity (its parent) in a side table, and serves them as if they were part of it:

- **properties**: keys the application defines (`locale`), served flat on the entity, stored as rows of the kind `internal`
- **the `attributes` map**: free-form keys of your users (`attributes.department`), stored as rows of the kind `custom`

Values keep their type (string, number, boolean, JSON). The entity and its attribute rows are written in one transaction.

<img src="https://raw.githubusercontent.com/tada5hi/repoly/738739c1e7524503ed138d86cbcc4743db19f736/.github/assets/attribute-store.svg" alt="accounts.insert takes an entity with name, tenantId, locale and an attributes map. In one transaction, name and tenantId are written to the accounts table, and locale as an internal row, department and level as custom rows to the account_attributes table, each with its value type. On better-sqlite3 the writes run without a transaction." width="100%" />

### Define a store

Declare an entity for the table, describe the store, and hand it to the repository of the parent. The parent needs a single primary property, of any name: with another key, a query, a write, and a read by name that finds a row throw a `TypeError`.

```typescript
import type { AttributeKind, AttributeValue, AttributeValueType } from 'repoly';
import type { AttributeRow, AttributeStore } from '@repoly/typeorm';
import { defineAttributeKeyResolvers, saveWithAttributeStore } from '@repoly/typeorm';
import { Index, JoinColumn, ManyToOne, UpdateDateColumn } from 'typeorm';

@Entity({ name: 'accounts' })
class Account {
    @PrimaryGeneratedColumn('uuid')
    id!: string;

    @Column({ type: 'varchar', length: 128 })
    name!: string;

    @Column({ type: 'varchar', length: 128, nullable: true })
    tenantId!: string | null;

    @UpdateDateColumn()
    updatedAt!: Date;

    // served by the attribute store, no columns
    declare locale?: string | null;

    declare apiKey?: string | null;

    declare attributes?: Record<string, AttributeValue>;
}

@Entity({ name: 'account_attributes' })
@Unique(['name', 'accountId', 'kind'])
@Index(['kind', 'name', 'valueHash'])
class AccountAttribute implements AttributeRow {
    @PrimaryGeneratedColumn('uuid')
    id!: string;

    @Column({ type: 'varchar', length: 255 })
    name!: string;

    @Column({ type: 'varchar', length: 16, default: 'custom' })
    kind!: `${AttributeKind}`;

    @Column({ name: 'value_type', type: 'varchar', length: 16 })
    valueType!: `${AttributeValueType}`;

    @Column({ type: 'text', nullable: true })
    value!: AttributeValue;

    @Column({ name: 'value_hash', type: 'varchar', length: 64, nullable: true, select: false })
    valueHash?: string | null;

    @Column({ type: 'varchar' })
    accountId!: string;

    @ManyToOne(() => Account, { onDelete: 'CASCADE' })
    @JoinColumn({ name: 'accountId' })
    account?: Account;

    @Column({ type: 'varchar', length: 128, nullable: true })
    tenantId!: string | null;
}

const accountStore: AttributeStore = {
    target: AccountAttribute,
    foreignKey: 'accountId',
    properties: ['locale', 'apiKey'],
    custom: true,
    unhashed: ['apiKey'],
    scopeProperties: ['tenantId'],
};

class AccountRepository extends TypeormEntityRepository<Account> {
    constructor(repository: Repository<Account>) {
        super(repository, {
            alias: 'account',
            target: Account,
            entity: 'account',
            requiredProperties: ['id'],
            attributes: accountStore,
            query: {
                schema: defineSchema<Account>({ name: 'account' }),
                keyResolvers: defineAttributeKeyResolvers({ account: accountStore }),
            },
        });
    }

    /** A save that deletes the properties the entity does not carry. */
    async replace(entity: Account): Promise<Account> {
        return this.persist(() => saveWithAttributeStore(
            this.repository,
            accountStore,
            entity,
            { replace: true },
        ));
    }
}
```

The entity of the rows is yours. The store goes by its property names only, so database names, defaults and further columns (dates, for example) are up to you:

- **`id`, `name`, `kind`, `valueType`, `value` and `valueHash` are required** (the type `AttributeRow`). Without one of them, a query, a write, and a read by id or name that finds a row throw a `TypeError` that names it.
- **`value` is a nullable text column without a `transformer`**: the store encodes and decodes it.
- **`valueHash` is nullable and has `select: false`**, so that no read answers the hash. Filters compare it: the index over `kind`, `name` and `valueHash` serves them.
- **The foreign key has a many-to-one relation to the parent**, and the unique key covers `name`, the foreign key and `kind`.
- **The scope properties** of the store are columns as well.

To share the columns between several tables, put them in an abstract class of your own. A column the entity declares again does not replace the one of its base class, TypeORM ignores it: leave out of the base class what differs.

### Store options

| Option | Type | Default | Description |
|---|---|---|---|
| `target` | `EntityTarget` | required | The entity of the rows. |
| `foreignKey` | `string` | required | The property of a row that names its parent. |
| `properties` | `string[] \| 'all'` | none | The names served as properties. `'all'`: every internal row, and every key of a write that is no column, relation or embedded object of the parent. |
| `custom` | `boolean` | `false` | Whether the custom rows are served as a map. |
| `customProperty` | `string` | `'attributes'` | The property of the parent that holds this map. |
| `unhashed` | `string[]` | none | Names stored without a hash. List every secret: filters compare an unsalted hash, which would let an attacker with the table guess the value offline. |
| `scopeProperties` | `string[] \| Record<string, string>` | none | Properties copied from the parent onto the rows, by name or as a map of parent property to row property. |
| `customKeysMax` | `number` | `100` | A parent holds at most this many custom rows. |
| `customValueLengthMax` | `number` | `4096` | The encoded text of a custom value is at most this long. |

### Write

```typescript
declare const accounts: AccountRepository;

const account = await accounts.insert(accounts.create({
    name: 'peter',
    tenantId: 'a',
    locale: 'de',
    attributes: { department: 'sales', level: 3 },
}));

const stored = await accounts.findOneBy({ id: account.id });

await accounts.save(accounts.merge(stored!, {
    locale: null, // deletes the property
    attributes: { level: 4 }, // sets one key, keeps department
}));
```

| Value of a property or a key of the map | Effect |
|---|---|
| `null` | Deletes the row. |
| `undefined`, or not carried | Leaves the row alone. |
| anything else | Sets the row. |

- **Nothing is deleted by leaving it out**, unless you call `saveWithAttributeStore` with `replace`: `true` deletes every property the write does not carry, a predicate `(name) => boolean` the ones it names. It never deletes custom attributes. Call it through `persist`.
- **Scope properties are copied onto the rows a write names only.** When a scope property of a parent changes, its other rows keep the old value: rewrite them yourself.
- `EntityValidationError` is thrown for more custom attributes than `customKeysMax`, a map that is no object, a name that is empty or longer than 255 characters, and the names `__proto__`, `constructor` and `prototype`.
- **Custom keys and values are checked on every write**, with `isAttributeKeyValid` and `isAttributeValueValid` of [`repoly`](https://github.com/tada5hi/repoly/tree/master/packages/core#custom-attribute-checks): a key no filter could reach, or a value longer than `customValueLengthMax`, throws `EntityValidationError`. `null` deletes a key of any form. A stored key that is invalid (written past the store) makes a save of the parent that carries it fail until it is deleted. A stored value over the bound (after lowering it) is accepted as long as it is unchanged, by a save of the parent and by the attribute repository. Properties are not checked this way.
- A write that changes attribute rows only sets the update date of the parent, by the clock of the database. One that changes nothing does not. A `beforeUpdate` subscriber finds a function there, the SQL expression, and `afterUpdate` the stored date. A `transformer` of the update date column receives that function in `to` as well, so `to` has to pass through a value that is not a date (a strict `to: (d) => d.toISOString()` throws).
- **Store a new entity with an id of its own through `insert`.** `save` treats it as an update and locks a row that does not exist, on which concurrent writers can deadlock on mysql.
- Inside your own transaction, a write of custom attributes should come before any plain read: it locks the parent before it counts, and an older snapshot on mysql would miss rows.
- mysql compares names without regard to case under its default collation: writing `department` where `Department` is stored ends in a conflict there.
- Write attribute rows through the store or the attribute repository. A plain TypeORM read answers the stored text of a value, and a plain write stores no hash, so that no filter finds the row.

### Read

| Read | Properties | `attributes` map |
|---|---|---|
| `findOneById`, `findOneByName`, `findOneByIdOrName` | all that are set | all keys |
| `findOneBy`, `findManyBy` | none | none |
| `findMany`, `findOneWithQuery` | the ones the query names, all listed ones without a projection | the keys the query names (`attributes.department`), or all of them (`attributes`) |

`findOneBy` loads nothing on purpose: what a write loads there is not written back. After a save the entity carries its stored properties, and the map only when the write named it.

A property that is not set is absent from a read by id or name, and `null` in a query read.

### Query and filter

Query reads get their keys from key resolvers, which the store does not register by itself. `defineAttributeKeyResolvers` takes a store per schema name. With several stores, build one map and hand it to every repository: a resolver also serves its entity through the relations of others.

```typescript
await accounts.findMany(defineQuery({
    fields: ['name', 'locale', 'attributes.department'],
    filters: { 'attributes.department': 'sales' },
}));
```

- Filters test equality, a list of values, or null. Other operators (contains, less than) are refused.
- Text matches without regard to case. A number or a boolean also matches a string of the same text.
- JSON values and names in `unhashed` are never matched.
- A store with `properties: 'all'` has no list of its names. Pass the ones a query may read: `{ account: { store, keys: ['locale'] } }`.

### Attribute repository

`TypeormAttributeRepository` serves the custom rows as entities of their own, e.g. for an endpoint per attribute. Give it the same store as the parent, so that both writers agree on the bound, the scope properties and the secrets.

```typescript
import { TypeormAttributeRepository } from '@repoly/typeorm';

class AccountAttributeRepository extends TypeormAttributeRepository<AccountAttribute> {
    constructor(repository: Repository<AccountAttribute>) {
        super(repository, {
            alias: 'accountAttribute',
            target: AccountAttribute,
            entity: 'account attribute',
            store: accountStore,
        });
    }
}

const accountAttributes = new AccountAttributeRepository(dataSource.getRepository(AccountAttribute));

await accountAttributes.save(accountAttributes.create({
    accountId: account.id,
    name: 'region',
    value: 'eu',
}));
```

- Values are decoded on a read and encoded on a write. Internal rows are never served, by id, by name or by a query, and `save`, `remove` and `removeById` leave them alone: `save` throws `EntityNotFoundError` for one, `remove` ignores it, `removeById` answers `false`. `updateById` writes a custom row through `save` and answers `false` for an internal one; its patch takes the name, the value and the parent, and `load: false` is refused, see [Update by id](#update-by-id). The row `beforeRemove` gets from `removeById` is the stored one, not decoded.
- `save` and `insert` check the key and the value a row carries like a write of the store does; what an update leaves out is not checked again. A `null` value is stored here, while it deletes a key of the map.
- A new row has to name its parent, which has to be stored (`EntityValidationError` otherwise). The scope properties come from the parent, whatever the row carries.
- `save` of a row with an id updates it, and throws `EntityNotFoundError` when it is not stored any more. What the row leaves out stays. Use `insert` for a new row with an id of its own.
- A lookup by name answers `null` unless you set `nameProperty`: a name is unique per parent only, so it answers any one of the custom rows of that name.
- A subclass that overrides `restrictQuery`, `extendOne` or `extendMany` has to call `super`.

## Databases

| Database | Transactions and row locks | Tested |
|---|---|---|
| postgres | yes | yes |
| mysql | yes | yes |
| better-sqlite3 | transactions on one shared connection, see [Failures](#failures); no row locks | yes |
| cockroachdb, mariadb, mssql, oracle | yes | no |
| any other | as better-sqlite3 | no |

On sqlite, TypeORM counts the composite key of a joined `findMany` by concatenating its columns with `|;|`: keys containing that text can miscount `total`.

On better-sqlite3 a single `save` or `insert` opens no transaction: outside of `transaction`, an entity whose attribute rows are refused by the database stays stored. Without row locks concurrent writers can exceed `customKeysMax`.

## Running the specs on postgres and mysql

`npm run test` uses better-sqlite3 in memory. The specs of locks and rollbacks need a server. **They drop the schema of the database they run on.** From the root of the repository, after `npm run build`:

```bash
docker run -d --rm --name repoly-pg -e POSTGRES_PASSWORD=start123 -e POSTGRES_DB=app -p 55432:5432 postgres:17
docker run -d --rm --name repoly-mysql -e MYSQL_ROOT_PASSWORD=start123 -e MYSQL_DATABASE=app -p 53306:3306 mysql:8.4

DB_PORT=55432 npm run test:postgres -w packages/typeorm
DB_PORT=53306 npm run test:mysql -w packages/typeorm
```

For another server, set `DB_TYPE` (`postgres` or `mysql`), `DB_HOST`, `DB_PORT`, `DB_USERNAME`, `DB_PASSWORD` and `DB_DATABASE`, and run `npm run test -w packages/typeorm`.

## API

### Repository and query

| Export | Kind | Purpose |
|---|---|---|
| `TypeormEntityRepository`, `TypeormEntityRepositoryOptions` | abstract class, type | The base repository and its [options](#options). |
| `applyQuery`, `fetchMany`, `fetchOne` | functions | Apply a decoded query to a query builder of your own, and fetch its rows. Always fetch through these two: any other fetch skips `complete` and ships what a field condition denies. |
| `boundQueryPagination` | function | Keep the page of a query within the `maxLimit` of a schema, as `findMany` does, for a list read of your own: `applyQuery` does not. |
| `TypeormQueryOptions`, `ApplyQueryOptions`, `ApplyQueryOutput`, `FetchManyOutput` | types | Their options and answers. |
| `applyFilters`, `ApplyFiltersOptions` | function, type | Apply the filters of `findOneBy` and `findManyBy` to a query builder of your own. Check a `where` with `defineEntityFilters` of `repoly` first. `singleTable` refuses a condition on a relation. |
| `hasPrimaryKey` | function | Whether an entity carries every column of its primary key: without one it is a new row. |
| `insertEntity`, `saveEntity` | functions | The writes behind `insert` and `save`, for a write of your own: `Repository.insert` that sets null for a missing nullable column, and `Repository.save` that does not. Call them through `persist`. |
| `runInTransaction`, `TransactionOptions` | function, type | Run several statements in a transaction (from typeorm-extension), see [Transactions](#transactions). |
| `resolveLockMode` | function | The TypeORM lock of a lock mode on a database type. |

### Attribute store functions

`save` and `insert` of the repository cover the usual case. These are the parts, for a write or read of your own:

| Export | Purpose |
|---|---|
| `saveWithAttributeStore` | Write an entity and its attribute rows in one transaction. Options: `replace`, `write`, `insert`. Call it through `persist`. |
| `writeAttributeStore`, `isAttributeStoreChanged` | Write the attribute rows alone, or tell whether that would change one. The parent is an object holding its primary property and the scope properties. Runs on the manager as it is: call it in a transaction, after `lockAttributeParent` for custom attributes. |
| `lockAttributeParent`, `assertAttributeCapacity` | Lock the parent, then check the bound of custom attributes under that lock. The lock has to be the first read of the transaction. |
| `hydrateAttributeStore` | Load the store onto entities. |
| `carryAttributeStoreKeys`, `pickAttributeStoreKeys`, `getAttributeCustomProperty` | The keys of an object the store owns. |
| `defineAttributeKeyResolvers`, `buildAttributeKeyResolvers`, `buildAttributeKeySources`, `encodeAttributeFilterOperand` | The key resolvers of a query, and their parts. |
| `encodeAttributeColumns`, `hashAttributeValue` | The value columns of a row, for a write of your own. |

### Attribute store classes, types and constants

| Export | Kind |
|---|---|
| `TypeormAttributeRepository` | abstract class |
| `AttributeStore`, `AttributeStoreParent`, `AttributeParentId`, `AttributeStoreInput`, `AttributeStoreWriteOptions`, `AttributeStoreSaveOptions`, `AttributeKeyResolverInput`, `TypeormAttributeRepositoryOptions` | types |
| `AttributeRow` (decoded), `AttributeStoreRow` (stored), `AttributeColumns` | types |
| `ATTRIBUTE_CUSTOM_PROPERTY_DEFAULT` | constant |

## License

Made with 💚

Published under [MIT License](https://github.com/tada5hi/repoly/blob/master/LICENSE).
