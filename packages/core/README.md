<div align="center">

<img src="./assets/logo.svg" alt="repoly logo: a blue chameleon" width="128" height="128" />

<h1>repoly</h1>

[![npm version](https://img.shields.io/npm/v/repoly)](https://www.npmjs.com/package/repoly)
[![CI](https://github.com/tada5hi/repoly/actions/workflows/main.yml/badge.svg)](https://github.com/tada5hi/repoly/actions/workflows/main.yml)

**The repository contract of repoly: the interface, its result types, errors and the attribute value codec.**

Write services against `IEntityRepository` and choose the implementation outside of them:<br>
on a database, in memory, or one of your own.

[Why](#why-repoly) · [Installation](#installation) · [Usage](#usage) · [Contract](#the-contract) · [Implementations](#implementations) · [Errors](#errors) · [Attribute codec](#attribute-value-codec) · [API](#api)

</div>

---

## Why repoly?

A service that imports its ORM inherits what that ORM decides: what a missing row answers, what a duplicate looks like, which write overwrites. This package fixes those answers in one interface, and every implementation has to keep them.

| Concern | An interface per service | repoly |
|---|---|---|
| **Missing row** | `null`, `undefined` or an error, per method | `null` or an empty list, a read never throws for it |
| **Create versus update** | Decided by each implementation | `insert` never overwrites, `save` inserts or updates by primary key |
| **Duplicates** | The error of the driver reaches the service | `EntityConflictError` with a stable `code` |
| **Conditions** | A dropped `undefined` widens the read unnoticed | Every condition is applied or refused with a `TypeError` |
| **Read, check, write** | A transaction handle passed through each method | `transaction(fn, { lock: 'write' })` hands `fn` a repository of the same class |
| **Running without a database** | A mock or a second implementation for each interface | An in-memory [implementation](#implementations), checked by the same contract suite as the ones on a database |

<img src="./assets/contract.svg" alt="A service depends on the interface IEntityRepository alone. Its reads answer null or an empty list for a missing row, save inserts or updates by primary key, insert never overwrites, checkUniqueness reports a taken key, and a transaction that throws discards its writes. The implementation is passed in from outside: on a database, in memory, or one of your own." width="100%" />

## Installation

```bash
npm install repoly --save
```

This is the contract alone, it stores nothing: add one of the [implementations](#implementations), or write your own and check it with the contract suite of [@repoly/test-kit](https://github.com/tada5hi/repoly/tree/master/packages/test-kit).

ESM only, Node.js 24 or later. The package has no database dependency.

## Usage

```typescript
import type { IEntityRepository } from 'repoly';
import { EntityNotFoundError } from 'repoly';

type Article = {
    id: string,
    name: string,
    tenantId: string | null,
    views: number,
};

class ArticleService {
    constructor(private readonly articles: IEntityRepository<Article>) {}

    async rename(id: string, name: string): Promise<Article> {
        const article = await this.articles.findOneBy({ id });
        if (!article) {
            throw new EntityNotFoundError({ entity: 'article' });
        }

        await this.articles.checkUniqueness({ name }, article);

        return this.articles.save(this.articles.merge(article, { name }));
    }

    async view(id: string): Promise<void> {
        await this.articles.transaction(async (articles) => {
            const article = await articles.findOneBy({ id });
            if (article) {
                await articles.save(articles.merge(article, { views: article.views + 1 }));
            }
        }, { lock: 'write' });
    }
}
```

## The contract

| Method | Behaviour |
|---|---|
| `findMany(query?)` | The page a [rapiq](https://github.com/tada5hi/rapiq) query asks for: `{ data, meta: { total, limit?, offset? } }`. `total` ignores the pagination. Takes a decoded query (`IQuery` of `@rapiq/core`) or the input `defineQuery` builds one from. |
| `findOneById(id)` | The entity of that primary key, or `null`. Throws a `TypeError` for an entity without a single primary property. |
| `findOneByName(name, { scope }?)` | The entity of that name, or `null`. |
| `findOneByIdOrName(idOrName, { scope }?)` | By primary key first, then by name. Without a single primary property by name only. `scope` narrows the lookup by name only. |
| `findOneBy(where)`, `findManyBy(where)` | By a record of property values or a built condition, see [Conditions](#conditions). `findManyBy` answers the rows in the order of the store: an ordered read is a `findMany` with `sorts`. |
| `create(data)`, `merge(entity, data, { undefined }?)` | Build or change an entity without storing it. `create` assigns no primary key, the write may generate one. `merge` skips a property that is `undefined` in `data`, see [clearing a property](#clearing-a-property). |
| `save(entity)` | Insert, or update by primary key. |
| `insert(entity)` | Insert, never overwrite. Answers a copy, the entity passed is left as it was. |
| `upsert(entity, { by }?)` | Insert, or replace the row that holds the same primary key, or the same unique key `by` names. Answers the row as it is stored. |
| `upsertMany(entities, { by, chunkSize }?)` | `upsert` for many entities, all or nothing. The last one of a key wins. |
| `updateById(id, patch, { load }?)` | Set the properties of `patch` on the row of that primary key, without ever inserting. Answers whether a row has the id. With `load: false` in one statement, without a read. |
| `remove(entity)` | Delete the row. |
| `removeById(id, { load }?)` | Delete the row of that primary key. Answers whether a row was deleted. With `load: false` in one statement, without a read. |
| `saveMany(entities, { chunkSize }?)` | `save` for many entities, all or nothing, at most `chunkSize` rows per statement (default: 500, maximum: 900). Answers them in the order passed. |
| `removeMany(entities, { chunkSize }?)` | `remove` for many entities, all or nothing, at most `chunkSize` rows per statement (default: 500, maximum: 900). |
| `removeManyBy(where, { load }?)` | Delete every row the condition matches, all or nothing, and answer how many. An empty condition throws a `TypeError`. |
| `validateRelations(data)` | Check that every relation `data` refers to (e.g. by `accountId`) names an entity that exists, and attach it to the relation property of `data`. Throws `EntityRelationError` (an `EntityValidationError`) for a missing one. |
| `checkUniqueness(data, existing?)` | Check the unique keys before a write. |
| `transaction(fn, options?)` | Run `fn` with a repository of the same class, bound to a transaction. |

### Primary key

The primary key is the one of the entity: a property of any name, or several (a junction of `accountId` and `roleId`). An entity that misses a property of it is a new row for `save`, and nothing to do for `remove`. Read a row with a composite key by its properties: `findOneBy({ accountId, roleId })`.

### Reads

A read that finds nothing answers `null` (or an empty list), it never throws. Decide in the service whether a missing row is an error, and throw `EntityNotFoundError` there.

`scope` maps property names to values the entity has to match besides its name, for names that are unique per tenant, project or similar. Without it the lookup is open:

```typescript
declare const articles: IEntityRepository<Article>;

await articles.findOneByName('intro', { scope: { tenantId: 'a' } });

// the article without a tenant
await articles.findOneByName('intro', { scope: { tenantId: null } });
```

A scope value of `undefined` (an owner that could not be resolved) matches nothing. A property the repository is not configured to scope by throws a `TypeError`.

### Conditions

`findOneBy` and `findManyBy` take a record, whose fields and values are checked against the entity type, or a condition built with the helpers of [@rapiq/core](https://github.com/tada5hi/rapiq):

```typescript
import { and, eq, gte, or } from '@rapiq/core';

declare const articles: IEntityRepository<Article>;

await articles.findOneBy({ name: 'intro', tenantId: null }); // null matches IS NULL
await articles.findManyBy({ name: ['intro', 'summary'] }); // any of the values
await articles.findManyBy({ views: { $gte: 10 } }); // an operator
await articles.findManyBy(and(gte('views', 10), or(eq('tenantId', 'a'), eq('tenantId', null))));

// checks the field name of a built condition, not its value
eq<Article>('tenantId', 'a');
```

- **Never put an unchecked value from outside into a record.** An object is read as operators: `findOneBy({ name: body.name, secret: body.secret })` with the body `{"name":"peter","secret":{"$ne":"x"}}` finds the row of someone who does not know the secret. Validate the value as a scalar, or pass it through `eq('secret', body.secret)`, which never reads an object as operators and throws a `TypeError` for one that looks like them. That check refuses every object with a top level key that starts with `$`, a legitimate JSON document such as `{ $schema: ... }` or `{ $ref: ... }` included.
- **Every condition is applied or refused, none is dropped.** An `undefined` value, an empty object (`{ name: {} }`), an empty group (`or()`), and a `where` that is neither a plain object nor a built condition (a `Map`, a promise nobody awaited) throw a `TypeError` before anything is read. `{}` matches every row.
- A negated condition (`ne`, `not`) matches an unset property too.
- A condition that requires the primary key to equal a value no row can have matches nothing. Below an `or` or a `not`, and in a negated condition, such a value may be refused.
- Text equality is the one of the property. `findMany` folds the case instead, as rapiq does by default.
- With the lock of a transaction, `findOneBy` may refuse a condition on a relation.
- In generic code (`<T extends { id: string }>`) a record does not type-check: use `eq('id', id)`.

`findMany` takes the same record or condition as `filters`, and refuses an `undefined` value of it as well. A query that is already decoded is taken as it is.

### Writes

- **`save` merges onto the stored row.** An update leaves a property alone that is absent or `undefined` in the entity; `null` sets it to null. It throws `EntityConflictError` when a unique key is taken.
- **`save` hands back the entity you passed**, plus what the store generated. A nullable property it did not carry stays absent, so saving it again erases nothing: read the row again when you need all of it. A new entity without a primary key carries every column, as after `insert`.
- <a id="clearing-a-property"></a>**`merge(entity, data, { undefined: 'clear' })` sets a property to `null` that is `undefined` in `data`**, for a model that uses `undefined` for "not set". It is `null` and not `undefined`, since `save` leaves an `undefined` one alone. A primary property keeps its value, and so does a property `data` does not have. It covers properties that hold a value: name what to clear in a nested object (an embedded one, an attribute map) as `null` yourself.
- **A relation is written by its reference value** (`accountId`), not by an object (`account: { id }`): an implementation may ignore the object, and then stores no reference. Change a reference with `merge(entity, { accountId })`: the new value wins over an account `validateRelations` attached before.
- **`insert` never overwrites.** It throws `EntityConflictError` when the primary key or a unique key is already stored. Use it for new entities, above all for ones with a key of their own.
- **`insert` hands back a copy**, of the same class, with every property as it is stored (a generated id, `null` for a nullable property the entity did not carry). The entity you passed is left as it was, so a frozen one works: go on with the answer.
- **`upsert` replaces, where `save` merges.** For "the latest value for this key", without a read and without a race between two writers:

  ```typescript
  const stored = await articles.upsert(
      articles.create({ name: 'intro', tenantId: 'a', views: 0 }),
      { by: ['name', 'tenantId'] },
  );
  ```

  - `by` names the primary key (the default) or one declared unique key, in any order. Anything else throws a `TypeError`.
  - A replaced row keeps its primary key, whatever the entity carries. **A property the entity leaves out gets what a new row would**: its default, else `null`.
  - Another unique key that is taken by another row throws `EntityConflictError`. A property of the key the entity leaves out counts as its default. As in a unique index, one that is `null` equals none: such an entity is inserted.
  - It answers a new object and leaves the one you passed as it was. An implementation may write in one statement, so an override of `save` or a hook may not run.
- **`updateById` writes the patch and never inserts.** A caller that holds an id and the values to change says "update, never insert" with it, where `save` inserts a row that is missing:

  ```typescript
  const found = await articles.updateById(id, { views: 10, summary: null });
  ```

  - It answers whether a row has the id, also when the patch changed none of its values. An id no row can have answers `false`.
  - A property that is `undefined` in the patch is left alone, `null` sets it to null. A patch without a defined property writes nothing and answers whether the row exists.
  - **The patch takes the properties the entity itself stores, without the primary one.** The primary property, the object of a relation, a path (`author.name`), `__proto__` or an unknown key throws a `TypeError` before anything is written. So does a function as a value, an id that is no string (`undefined`, `null`, a number, an object), and an entity without a single primary property.
  - It throws `EntityConflictError` and `EntityRelationError` as `save` does, and sets what the store generates for an update (an update date). An implementation that read the entity may write nothing when the patch changes none of its values.
- **`remove` of an entity that is not stored is a no-op.** The object you pass keeps its primary key.
- **`removeById` answers whether it deleted a row**: of two callers that remove the same id at once, one gets `true`. An id no row can have answers `false`; an id that is no string (`undefined`, `null`, a number, an object) and an entity without a single primary property throw a `TypeError`.
- **`updateById` and `removeById` may read the entity first, `load: false` forbids it.** By default an implementation may read the entity and write it as `save` or `remove` does, so that what it runs for an entity (a hook, a subscriber of its store) runs. With `{ load: false }` it writes in one statement without that read where it can, and such a hook or subscriber gets no entity or does not run. The answers, the rules for the id and the patch and the errors are the same. What an implementation has to run for an entity is in its README: `@repoly/typeorm` reads by default. `@repoly/memory` and `@repoly/drizzle` read for a `removeById` when their `beforeRemove` hook is overridden; without an override, and for an `updateById`, nothing there needs the entity and both values write the same way.
- **`removeManyBy` deletes what `findManyBy` finds** by the same condition, in one statement unless a hook needs the rows (`load: false` forbids that read). A condition that names nothing (`{}`, `and()`) is refused, so no slip empties the store. An implementation may refuse a condition on a relation.
- **A write the store refuses for a value throws `EntityValidationError`**: `null` where a value is needed, text that is too long, a wrong type. `property` names it where the store does.
- **A write the store refuses for a relation throws `EntityRelationError`**: a reference to an entity that does not exist, or the removal of an entity that is still referred to. `validateRelations` throws the same error for the first before the write, with a message that names the relation. `relation` holds the property of the relation where the store names it, on a refused removal the one of the entity that still refers.

### Uniqueness

`checkUniqueness(data, existing)` leaves out the row of `existing`, and takes a property `data` does not define from it (without `existing`, it counts as null). It throws `EntityConflictError` when another entity holds one of the unique keys.

It is stricter than a SQL unique index about null: two null properties are equal here, unless the whole key is null. With a unique key over `name` and `tenantId`, `checkUniqueness` refuses a second `intro` without a tenant, while `save` and `insert` let it through, as the index does. Call it before the write when that matters; the write itself still reports a conflict that appears in between.

Inside a transaction, `checkUniqueness` and `validateRelations` see what the transaction has written and removed.

### Transactions

When `fn` throws, its writes are discarded and `transaction` rejects with the same error.

| Option | Default | Description |
|---|---|---|
| `lock` | `'none'`, in a nested call the lock of the outer one | The lock single-entity reads (`findOneBy`, `findOneById`) take inside the callback: `'none'`, `'read'` (others may read the entity with the same lock, a writer waits: for a transaction that writes other entities on the strength of this one), `'write'` (the read locks the entity against other writers until the transaction ends) or `'write-non-key'` (the same, for a writer that leaves the identity of the entity alone, so that others may start referring to it meanwhile where the store supports that). |
| `join` | `true` | Run in the transaction already open on this repository. `false` nests another one, which can fail alone. |

A joined callback shares the outer transaction: when it throws and the outer callback catches the error, its writes stay.

After a failed write the transaction may be unusable, also when the callback catches the error (it is on postgres). A failure you want to survive belongs in a nested transaction with `join: false`:

```typescript
import { isEntityConflictError } from 'repoly';

declare const article: Article;
declare const draft: Article;

await articles.transaction(async (outer) => {
    await outer.save(article);

    try {
        await outer.transaction((inner) => inner.insert(draft), { join: false });
    } catch (e) {
        if (!isEntityConflictError(e)) {
            throw e;
        }
    }
});
```

A transaction the store gives up on to resolve a deadlock throws `EntityDeadlockError` from the write or the locking read it hit. Nothing of it is stored: run the whole transaction again. Two transactions that read an entity with `'read'` and then both write it end like that, so read what you will write with `'write'`.

Never run nested transactions of one transaction in parallel: they nest, they do not interleave.

How far an implementation keeps these guarantees depends on its store: read the transactions section of the [implementation](#implementations) you use.

## Implementations

| Package | Store |
|---|---|
| [@repoly/typeorm](https://github.com/tada5hi/repoly/tree/master/packages/typeorm) | A database, through TypeORM |
| [@repoly/memory](https://github.com/tada5hi/repoly/tree/master/packages/memory) | The process |

For one of your own, implement `IEntityRepository` and pass what a caller hands you through the helpers of this package:

- `defineEntityFilters(where)` checks the `where` of `findOneBy` and `findManyBy`, and answers the filters.
- `defineEntityRemovalFilters(where)` does the same for `removeManyBy`, and refuses an empty condition.
- `resolveUpsertKey(by, primaryProperties, uniqueProperties)` answers the key of an `upsert`, and refuses one that is not declared. `splitUpsertEntities(entities, size, readKey)` splits an `upsertMany` into statements that name no key twice.
- `defineEntityQuery(query)` does the same for the input of `findMany`.
- `dropUnmatchableIds(filters, primaryProperty, isId)` drops the ids no row can have, and answers `undefined` when nothing can match.
- `resolveMergeData(data, options, primaryProperties)` answers what `merge` applies. Leave out what is still `undefined` in it: every such property by default, a primary one with `clear`.
- `resolveChunkSize(options)` answers the chunk size of a `saveMany` or `removeMany`, and refuses one that is no positive integer.
- `resolveEntityPatch(patch, isProperty)` answers the properties an `updateById` sets, without the ones that are `undefined`. It refuses a path, `__proto__`, a function as a value, and every property your `isProperty` does not know as a stored one an update may set (not the primary one).

Throw `EntityConflictError` for a taken key and `EntityRelationError` for a missing relation and for a removal the store refuses because the entity is still referred to. Run the contract suite of [@repoly/test-kit](https://github.com/tada5hi/repoly/tree/master/packages/test-kit) against it, as the implementations of this repository do.

## Errors

| Class | `code` | Guard | Default message |
|---|---|---|---|
| `EntityConflictError` | `ENTITY_CONFLICT` | `isEntityConflictError` | `The entity already exists.` |
| `EntityNotFoundError` | `ENTITY_NOT_FOUND` | `isEntityNotFoundError` | `The entity could not be found.` |
| `EntityDeadlockError` | `ENTITY_DEADLOCK` | `isEntityDeadlockError` | `The transaction on the entity was given up to resolve a deadlock.` |
| `EntityValidationError` | `ENTITY_VALIDATION` | `isEntityValidationError` | `The entity is not valid.` |
| `EntityRelationError` | `ENTITY_RELATION` | `isEntityRelationError` | `A relation of the entity does not hold.` |

All extend `EntityError`, which extends `BaseError` of [@ebec/core](https://github.com/tada5hi/ebec). `EntityRelationError` extends `EntityValidationError`: `isEntityValidationError` matches it as well, `isEntityRelationError` tells it apart, and its `code` is its own. The constructors of these five take a message, or options: `property` (of a validation error) and `relation` (of a relation error) are read back from the error and part of its JSON, `entity` is the word for the entity in the default message, the others (`message`, `cause`, ...) are those of `@ebec/core`. The code is fixed. `cause` stays on the error for your logs, but `toJSON` and `JSON.stringify` leave it out: the message of a driver can hold stored values.

Use the guards, not `instanceof`: they compare the code, so an error of a second copy of the package matches too. `isEntityError` matches every subclass of `EntityError`, your own included. That makes it the place to map repoly's errors to yours:

```typescript
import { EntityErrorCode, isEntityError } from 'repoly';

function toStatusCode(error: unknown): number {
    if (!isEntityError(error)) {
        return 500;
    }

    switch (error.code) {
        case EntityErrorCode.CONFLICT:
        case EntityErrorCode.DEADLOCK:
            return 409;
        case EntityErrorCode.NOT_FOUND:
            return 404;
        case EntityErrorCode.VALIDATION:
        case EntityErrorCode.RELATION:
            return 400;
        default:
            return 500;
    }
}
```

## Attribute value codec

A key-value table holds values of any type in one text column. The codec turns a value into its canonical text and a type, and back. An implementation with an attribute store calls it for you; use it directly when you read or write such rows yourself.

```typescript
import { decodeAttributeRow, decodeAttributeValue, encodeAttributeValue } from 'repoly';

encodeAttributeValue('007'); // { valueType: 'string', value: '007' }
encodeAttributeValue(7); // { valueType: 'number', value: '7' }
encodeAttributeValue(true); // { valueType: 'boolean', value: 'true' }
encodeAttributeValue(['a']); // { valueType: 'json', value: '["a"]' }

decodeAttributeValue('number', '7'); // 7

// decodes the value of a row in place
decodeAttributeRow({ valueType: 'json', value: '["a"]' });
```

- `null`, `undefined`, arrays and objects are stored as JSON, `undefined` as `null`.
- A bigint, a RegExp, `NaN` and `Infinity` are stored as their string form and read back as a string.
- A string with a NUL character or an unpaired surrogate is stored as JSON, since a database text column can not hold it as it is.
- An unknown type and unreadable JSON decode to the stored text. A value that is not a string is returned as it is.
- The type `legacy` marks a row stored without a type: decoding infers it from the text. Encoding never produces it.
- **Decode a row once.** A decoded text read as its stored form again can change: a `json` row holding `"5"` decodes to the string `5`, and a second time to the number.

## Custom attribute checks

Keys and values your users make up need a check before they are stored. The attribute store of `@repoly/typeorm` runs these on every custom write; call them in your own validator to answer the user earlier.

```typescript
import { isAttributeKeyValid, isAttributeValueValid } from 'repoly';

isAttributeKeyValid('app.theme'); // true
isAttributeKeyValid('oidc:sub'); // true
isAttributeKeyValid('my key'); // false

isAttributeValueValid({ a: 1 }); // true
isAttributeValueValid(null); // false, null deletes a key
isAttributeValueValid('x'.repeat(5000)); // false
isAttributeValueValid('x'.repeat(5000), 8192); // true
```

- A key consists of dot-separated segments of letters, digits and `_`, with `-` and `:` inside a segment, and has at most 255 characters. No segment is `__proto__`, `constructor` or `prototype`. These are the keys a query can filter by (`filter[attributes.<key>]`).
- The length of a value is the one of its encoded text, at most 4096 characters by default. A value without one (a function, a symbol) is invalid.

## API

| Export | Kind | Purpose |
|---|---|---|
| `IEntityRepository` | interface | The contract. |
| `EntityRepositoryFindManyResult`, `EntityRepositoryPaginationMeta` | types | The answer of `findMany`. |
| `defineEntityFilters`, `defineEntityRemovalFilters`, `defineEntityQuery`, `dropUnmatchableIds`, `resolveChunkSize`, `resolveEntityPatch`, `resolveMergeData`, `resolveUpsertKey`, `splitUpsertEntities` | functions | For an implementation of the contract: the checked filters of a `where`, the query of a `findMany`, the filters without the ids no row can have, the chunk size of a `saveMany` or `removeMany`, the checked patch of an `updateById`, and the key and the statements of an upsert. |
| `EntityRepositoryLookupOptions` | type | `{ scope }` of a lookup by name. |
| `EntityRepositoryTransactionOptions`, `EntityRepositoryLockMode` | types | The options of `transaction`. |
| `EntityRepositoryChunkOptions` | type | The options of `saveMany` and `removeMany`. |
| `EntityRepositoryByIdOptions` | type | `{ load }` of `updateById` and `removeById`. |
| `EntityRepositoryMergeOptions` | type | `{ undefined }` of `merge`. |
| `EntityRepositoryUpsertOptions`, `EntityRepositoryUpsertManyOptions` | types | `{ by }` of `upsert`, and with `chunkSize` of `upsertMany`. |
| `EntityRepositoryRemoveManyByOptions` | type | `{ load }` of `removeManyBy`. |
| `ObjectLiteral` | type | `Record<string, any>`, the bound of an entity type. |
| `EntityError`, `EntityConflictError`, `EntityDeadlockError`, `EntityNotFoundError`, `EntityValidationError`, `EntityRelationError` | classes | See [Errors](#errors). |
| `isEntityError`, `isEntityConflictError`, `isEntityDeadlockError`, `isEntityNotFoundError`, `isEntityValidationError`, `isEntityRelationError` | functions | The guards. |
| `EntityErrorCode`, `EntityErrorOptions`, `EntityValidationErrorOptions`, `EntityRelationErrorOptions`, `ENTITY_ERROR_INSTANCE` | enum, types, symbol | The codes, the constructor options, and the marker `isEntityError` reads. |
| `encodeAttributeValue`, `decodeAttributeValue`, `decodeAttributeRow` | functions | See [Attribute value codec](#attribute-value-codec). |
| `AttributeValue`, `AttributeStoredValue`, `AttributeValueType` | types, enum | A value, its stored form, and the types it is stored as. |
| `AttributeKind` | enum | `internal` (a property the application defines) or `custom` (free-form data). |
| `isAttributeKeyValid`, `isAttributeValueValid` | functions | See [Custom attribute checks](#custom-attribute-checks). |
| `ATTRIBUTE_CUSTOM_KEYS_MAX_DEFAULT` | constant | `100`, the default bound of custom attributes per entity. |
| `ATTRIBUTE_VALUE_LENGTH_MAX` | constant | `4096`, the default bound of the encoded text of a custom value. |
| `ATTRIBUTE_NAME_LENGTH_MAX`, `ATTRIBUTE_NAMES_RESERVED` | constants | `255`, the bound of the name of an attribute, and the names none can have. |
| `isUUID` | function | Whether a value is a UUID of any version and variant. |

## License

Made with 💚

Published under [MIT License](https://github.com/tada5hi/repoly/blob/master/LICENSE).
