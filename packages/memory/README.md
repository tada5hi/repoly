<div align="center">

<img src="./assets/logo.svg" alt="@repoly/memory logo: an amber chameleon on a dashed branch" width="128" height="128" />

<h1>@repoly/memory</h1>

[![npm version](https://img.shields.io/npm/v/@repoly/memory)](https://www.npmjs.com/package/@repoly/memory)
[![CI](https://github.com/tada5hi/repoly/actions/workflows/main.yml/badge.svg)](https://github.com/tada5hi/repoly/actions/workflows/main.yml)

**An in-memory implementation of the repoly repository contract.**

Run a service without a database: in tests, in a prototype, or for data that may end with<br>
the process. It passes the same contract suite as [@repoly/typeorm](https://github.com/tada5hi/repoly/tree/master/packages/typeorm).

[Why](#why-repolymemory) · [Installation](#installation) · [Usage](#usage) · [Options](#options) · [Shared store](#shared-store) · [Transactions](#transactions) · [Limits](#limits) · [API](#api)

</div>

---

## Why @repoly/memory?

A service written against the contract runs on it unchanged, with the conflicts, lookups, list queries and rollback the contract promises, and no database to set up. Start a prototype on it and move to `@repoly/typeorm` later, keep data in it that need not be stored, or test against it.

In tests it takes the place of mocks. A mocked repository answers what the test told it to. It accepts a duplicate, forgets what was saved, and stays green when the service calls it in a way the real one would refuse.

| Concern | A mock per method | @repoly/memory |
|---|---|---|
| **Setup** | Stub the answer of every call the service makes | `seed` the rows, every method works on them |
| **Assertions** | Which methods were called | Which rows are stored afterwards, with `getAll` |
| **Duplicates** | Stub a rejection by hand | `uniqueProperties` answers with the `EntityConflictError` of the contract |
| **Rollback** | Not covered | A `transaction` that throws restores the rows |
| **Related entities** | Not covered | Repositories on one [store](#shared-store) refuse a broken reference, lock rows and commit together |
| **Refactoring the service** | Breaks when it calls another method | Keeps passing while the outcome is the same |
| **Drift from the database** | Goes unnoticed | The same contract suite runs against `@repoly/typeorm` |

Rows live in the process: they are gone when it ends, and other processes do not see them. It does not replace a test on your database either, where row locks, collations and projections behave differently, see [Limits](#limits).

## Installation

```bash
npm install repoly @repoly/memory --save
```

Use `--save-dev` when only your tests need it.

ESM only, Node.js 24 or later. The contract itself is documented in [repoly](https://github.com/tada5hi/repoly/tree/master/packages/core).

## Usage

In an application, hand it to the service in place of the database repository:

```typescript
import type { IEntityRepository } from 'repoly';
import { MemoryEntityRepository } from '@repoly/memory';

type Note = {
    id: string,
    name: string,
    text: string | null,
};

const notes: IEntityRepository<Note> = new MemoryEntityRepository<Note>({
    entity: 'note',
    defaults: { text: null },
    uniqueProperties: [['name']],
});

const note = await notes.insert(notes.create({ name: 'todo' }));

await notes.save(notes.merge(note, { text: 'write a readme' }));
```

In a test, seed the rows and assert what is stored afterwards:

```typescript
import type { IEntityRepository } from 'repoly';
import { isEntityConflictError } from 'repoly';
import { MemoryEntityRepository } from '@repoly/memory';
import { beforeEach, describe, expect, it } from 'vitest';

type User = {
    id: string,
    name: string,
    tenantId: string | null,
    active: boolean,
};

class UserService {
    constructor(private readonly users: IEntityRepository<User>) {}

    async deactivate(id: string): Promise<void> {
        const user = await this.users.findOneBy({ id });
        if (user) {
            await this.users.save(this.users.merge(user, { active: false }));
        }
    }
}

describe('UserService', () => {
    const users = new MemoryEntityRepository<User>({
        entity: 'user',
        defaults: { tenantId: null, active: true },
        uniqueProperties: [['name', 'tenantId']],
    });

    beforeEach(() => users.clear());

    it('should deactivate a user', async () => {
        const user = users.seed({ name: 'peter' });

        await new UserService(users).deactivate(user.id);

        expect(users.getAll()).toEqual([{ ...user, active: false }]);
    });

    it('should refuse a taken name', async () => {
        users.seed({ name: 'peter', tenantId: 'a' });

        await expect(users.insert(users.create({ name: 'peter', tenantId: 'a' })))
            .rejects.toSatisfy(isEntityConflictError);
    });
});
```

Rows are copied on every write and read, as a database does: changing an object you hold changes no stored row until you save it.

### Beyond the contract

These methods are its own, `@repoly/typeorm` does not have them:

| Method | Description |
|---|---|
| `seed(data)`, `seed([...])` | Store one or many rows synchronously, completed by `defaults`, and answer them. Throws `EntityConflictError` when the primary key or a unique key is taken. |
| `getAll()` | Copies of every stored row, in insertion order. |
| `clear()` | Remove every row, without `beforeRemove`. On a [store](#shared-store) it is refused while another entity refers to a row. |
| `withTransaction(repository)` | On a [store](#shared-store): this repository, bound to the transaction of another one. |
| `onValidateRelations(handler)` | Set what `validateRelations` runs. It accepts everything by default, and no write refuses a reference: the repository knows no other entity. On a [store](#shared-store) it runs after the `references` were checked. |

Without a store, `validateRelations` can not know your other entities, so tell it what to refuse. It attaches nothing by itself and throws what your handler throws: to mirror `@repoly/typeorm`, throw `EntityRelationError`:

```typescript
import { EntityRelationError } from 'repoly';
import { MemoryEntityRepository } from '@repoly/memory';

const members = new MemoryEntityRepository<{ id: string, userId: string }>();

members.onValidateRelations((data) => {
    if (data.userId !== 'known') {
        throw new EntityRelationError('The user does not exist.');
    }
});
```

## Options

| Option | Type | Default | Description |
|---|---|---|---|
| `defaults` | `Partial<T>` | none | Property values a new row (`save`, `insert`, `seed`) is stored with unless it names them, like the defaults of a table. Set a nullable property to `null` here, as a row of a database carries it. `create` does not apply them. |
| `primaryProperties` | `(keyof T)[]` | `['id']` | The properties of the primary key, which together identify a row. **Set it to the ones of your entity**, `@repoly/typeorm` reads them from its metadata. |
| `uniqueProperties` | `(keyof T)[][]` | none | The properties of each unique key. Without it only the primary key is unique. |
| `properties` | `(keyof T)[]` | unknown | The properties a row stores. With it, the patch of `updateById` throws a `TypeError` for any other property, as a database repository does from its schema, and so does a reference that names one. Without it every property is taken, and `updateById` stores a key the rows did not have. |
| `nameProperty` | `keyof T` | `'name'` | The property a lookup by name matches. |
| `scopeProperties` | `(keyof T)[]` | `[]` | The properties the `scope` of a lookup by name may hold. Any other one throws a `TypeError`, as with `@repoly/typeorm`. |
| `isId` | `(value: string) => boolean` | `isUUID` | Whether a value can be one of the single primary property. A read that requires any other string finds nothing (below an `or` or a `not`, and negated, such a value is refused with an error, see [Limits](#limits)), `remove` does nothing, and `updateById` and `removeById` answer `false`. A composite key is not checked. **Set it when your rows have ids like `'1'`.** |
| `entity` | `string` | `'entity'` | The word for the entity in the message of a conflict, and its name in the `store`, where it is required. |
| `store` | `MemoryStore` | rows of its own | Keep the rows in a store shared with other repositories, see [Shared store](#shared-store). |
| `references` | `MemoryEntityReference[]` | `[]` | The references to other entities of the `store`. Without a `store` they throw a `TypeError`. |

With a composite key (`primaryProperties: ['accountId', 'roleId']`), `findOneById` throws a `TypeError`, `findOneByIdOrName` looks up the name only, and a new row has to carry every property of the key: none is generated.

An unset (`null` or `undefined`) property of a unique key is read in two ways, as with `@repoly/typeorm`:

- `save`, `insert` and `seed` act like a SQL unique index: a key with an unset property never conflicts. `upsert` takes one of the keys in `by`, and inserts an entity that leaves a property of it unset, unless `defaults` has a value for it.
- `checkUniqueness` compares unset properties as equal, and skips a key only when all of its properties are unset.

## Shared store

A repository keeps its rows alone by default. Create several on one `MemoryStore`, and they behave like the tables of one database:

```typescript
import { MemoryEntityRepository, MemoryStore } from '@repoly/memory';

type Run = { id: string, name: string };
type Job = { id: string, runId: string | null, run?: Run };

const store = new MemoryStore();

const runs = new MemoryEntityRepository<Run>({ store, entity: 'run' });
const jobs = new MemoryEntityRepository<Job>({
    store,
    entity: 'job',
    references: [{ relation: 'run', properties: { runId: 'id' }, entity: 'run' }],
});

await runs.transaction(async (tx) => {
    const run = await tx.insert(tx.create({ name: 'first' }));

    // the same transaction, on the other repository
    await jobs.withTransaction(tx).insert(jobs.create({ runId: run.id }));
});

const [run] = runs.getAll();

await runs.remove(run!); // EntityRelationError: a job still refers to it
```

`entity` is the name of the rows in the store. Two repositories with the same name share the rows. They must declare the same `primaryProperties`, `uniqueProperties` and `references`, otherwise the second one throws a `TypeError`.

`MemoryStore` takes one option:

| Option | Type | Default | Description |
|---|---|---|---|
| `abortOnFailure` | `boolean` | `false` | Whether a write that is refused ends its transaction, also when the callback catches the error. **Set it when your database is postgres**, see [Transactions of a store](#transactions-of-a-store). |

### References

| Property | Description |
|---|---|
| `relation` | The property of the relation. `validateRelations` attaches the referenced entity to it, and the `EntityRelationError` names it. A write does not store it, and `updateById` refuses it. |
| `properties` | Each property that holds a reference value, with the property of the referenced entity it names. The former may be a path into a nested value: `{ 'source.runId': 'id' }`. Name several for a composite key. The properties of the referenced entity must be the primary key or a unique key of that entity. |
| `entity` | The name of the referenced entity in the store. |

- **Every write and every removal is checked, as with a foreign key**, `seed` and `clear` included. A reference with a property that is `null` or `undefined` is not checked.
- **The check runs at the end of the call.** `saveMany`, `upsertMany` and a `seed` of many rows may store a child before its parent, and `removeMany` and `removeManyBy` may remove both.
- **There is no cascade.** Remove what depends on a row first, e.g. in [`beforeRemove`](#hooks).
- `validateRelations` checks the references and attaches a copy of each referenced entity, as `@repoly/typeorm` does. Then the handler of `onValidateRelations` runs.
- To empty the store between two tests, call `store.clear()`. It ignores the references, and throws while a transaction is open: also the one of a single call that was not awaited.

### Transactions of a store

- **Others see the writes of a transaction once it commits.** It sees its own writes, and what others committed meanwhile (read committed).
- **The callback gets a repository bound to the transaction.** The one you called `transaction` on stays outside. Bind other repositories with `other.withTransaction(tx)`. They take over its `lock`.
- **A bound repository ends with its transaction**: later calls throw a `TypeError`.
- **A write locks its row and its unique values until the transaction ends.** Another write of them waits, then reads the row again. A write outside of a transaction is a small transaction of its own. Of two concurrent inserts with one unique key, the second gets the `EntityConflictError`.
- **`lock` is taken by `findOneBy` and `findOneById`**, with the rules of postgres:

| `lock` | Others that wait |
|---|---|
| `none` | none |
| `read` | writes of the row, and reads with `write` or `write-non-key` |
| `write-non-key` | writes of the row, and every read with a lock |
| `write` | the same, and writes that refer to the row |

- **A deadlock rejects with an `EntityDeadlockError`.** The request that closes the circle gets it. Its transaction is lost: every later call in it rejects, and `transaction` rejects also when the callback caught the error. Run the whole transaction again. Two transactions that read a row with `read` and then both write it are a deadlock too: read it with `write`.
- **A nested call with `join: false` is a savepoint.** It undoes its own writes when it throws. Its locks are kept until the outer transaction ends.
- **When `saveMany`, `upsertMany`, `removeMany` or `removeManyBy` with a hook fails, the transaction can not go on**, also when the callback caught the error. Run the call in a nested transaction with `join: false` to survive it. After another failed write you can go on, unlike on postgres.
- **With `new MemoryStore({ abortOnFailure: true })` every refused write ends the transaction, as on postgres**: later calls in it reject with the error of that write, and so does `transaction`. A service that catches a conflict and goes on then fails in its tests, not in production. A nested transaction with `join: false` confines the failure. `checkUniqueness` and `validateRelations` write nothing, so what they refuse ends nothing.
- **Do not await the outer repository in the callback** when it needs a row the transaction locks: it waits forever, as a second connection to a database does.
- `seed` and `clear` can not wait: they throw an `Error` when an open transaction locks what they need.

The bound repository is an object that inherits from your repository. No constructor runs, so a subclass may take any arguments, and its fields are there. Two things do not work in such a class:

- a function stored in a field (`find = () => this.findOneBy(...)`): it stays outside of the transaction. Use a method.
- a private `#field`: reading it throws a `TypeError`. Use a `private` one.

A repository held in a field is not bound with it: call its `withTransaction(this)`.

## Transactions

This is the behaviour of a repository without a store. For the other one see [Transactions of a store](#transactions-of-a-store).

- A callback that throws restores the rows of this repository to what they were before it, and the error is rethrown.
- Transactions of one repository run one after the other. They are not isolated from writes outside of them: a rollback undoes those as well.
- A nested call joins the open transaction. With `join: false` it undoes its own writes when it throws.
- The callback gets the repository itself, and `lock` has no effect.
- **Never open transactions on two repositories in opposite order from concurrent flows**: each waits in the queue of the other one forever.

## Hooks

A subclass overrides one protected method:

| Member | Kind | Description |
|---|---|---|
| `beforeRemove(entity)` | override | Runs before `remove`, `removeMany` and `removeById` remove a row (not for a `removeById` with `load: false`), e.g. to remove what depends on it. It gets a copy of the row as it is stored, and runs for a stored row only. Write through `this`, the repository of the transaction: there is no second argument as in `@repoly/typeorm`. |

```typescript
class ArticleRepository extends MemoryEntityRepository<Article> {
    constructor(private readonly comments: MemoryEntityRepository<Comment>) {
        super();
    }

    protected override async beforeRemove(article: Article) {
        await this.comments.removeMany(await this.comments.findManyBy({ articleId: article.id }));
    }
}
```

On a [store](#shared-store) bind the other repository, so that its writes belong to the transaction:

```typescript
await this.comments.withTransaction(this).removeManyBy({ articleId: article.id });
```

- **The hook and the removal share one transaction** (an open one is joined): when the hook throws, or the transaction fails later, the row stays and what the hook wrote through this repository is undone. Rows of another repository are restored on a store only, when it was bound.
- **`removeById` reads the row for the hook by default.** Of several callers for one id, one gets `true` and runs the hook: the others wait for the transaction and find no row. With `{ load: false }` the row is removed without the hook.
- **`removeManyBy` runs the hook for each matching row**, in one transaction. `{ load: false }` removes the rows without it.
- **Without an override nothing changes**: no transaction is opened, and `load` has no effect.

## Limits

- **Nothing is persisted, and nothing is evicted.** The rows are held until you remove them or the process ends.
- **`load` matters for `removeById` and `removeManyBy` with an override of `beforeRemove` only**, see [Hooks](#hooks). For `updateById` it has no effect: there is no hook for an update and no subscriber, and `save` does nothing for an entity that a write by id leaves out. An override of `save` or `remove` in a subclass is not run by `updateById` or `removeById`.
- **A read by anything but a key scans the rows.** `findOneById`, and a condition of `findOneBy`, `findManyBy` or `removeManyBy` that requires a value for each property of the primary key or of one unique key, find the row by an index, unless a row holds a list, a date, a bigint or an object in that key. `findMany` always scans: it compares text without regard to case. A write finds its row, its unique keys and its references by an index.
- **A store has the locks of a database, not its isolation levels.** It is always read committed. A transaction the callback never ends keeps its locks: there is no timeout.
- **`findMany` ignores fields and relations.** It applies the filters, sorts and pagination of the query, and answers whole rows. A query with groups or aggregates throws an `AdapterError`, as with `@repoly/typeorm`. Null sorts and text collates as rapiq orders it in memory, which differs per database.
- **Conditions run on the rows, not on columns.** `findOneBy` and `findManyBy` evaluate them with [@rapiq/adapter-memory](https://github.com/tada5hi/rapiq). Text is compared with regard to case, where a mysql collation ignores it by default (as does `LIKE` on sqlite). A field the rows do not have reads as null, a malformed uuid in a column other than the primary one misses, and a relation is filtered as far as the rows carry it, also with a `lock`: `@repoly/typeorm` refuses each of these. A row value that is an array matches when one of its elements does.
- **An id `isId` refuses throws where it is not required**, e.g. `or(eq('id', 'foo'), eq('name', 'a'))` or `ne('id', 'foo')`: the `AdapterError` of `@rapiq/core` with the code `keyValueInvalid`. `@repoly/typeorm` throws the same one for a malformed uuid in a uuid column; with ids of another type it runs the query, and the value misses.
- **It knows the properties you name only.** A property that is neither in the row nor in `defaults` is absent, where a database answers `null`. A generated key is always a random UUID in a single primary property, assigned by the write and not by `create`. An unset natural key (a `code` the caller has to choose) gets one too, where a database refuses the row.
- **There is no attribute store.** Properties and an `attributes` map are plain keys of the row: a save replaces the whole map and keeps a `null` value, where `@repoly/typeorm` merges the keys and deletes an attribute that is `null`.

## API

| Export | Kind | Purpose |
|---|---|---|
| `MemoryEntityRepository` | class | The repository, also as a base class for one with methods of its own. |
| `MemoryEntityRepositoryOptions` | type | See [Options](#options). |
| `MemoryStore` | class | The rows of several repositories, see [Shared store](#shared-store). `clear()` removes all of them; `connect` is for the repository. |
| `MemoryStoreOptions` | type | The options of `MemoryStore`. |
| `MemoryEntityReference` | type | A reference of the option `references`. |
| `MemoryEntityDefinition` | type | What the store knows of an entity. |
| `MemoryEntityRepositoryRelationsHandler` | type | The handler of `onValidateRelations`, sync or async. |

## License

Made with 💚

Published under [MIT License](https://github.com/tada5hi/repoly/blob/master/LICENSE).
