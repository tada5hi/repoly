# TypeORM Repository

Invariants of `TypeormEntityRepository` (`packages/typeorm/src/repository/`).

- **The primary key comes from the entity metadata, never from a property named `id`**: the primary columns of the metadata for a query, `hasPrimaryKey` for new versus stored. `findMany` and every join of it group by all primary columns; one left out drops children on sqlite and is refused by postgres. An option for the id column was rejected: it can contradict the metadata.
- **The `isId` guard covers a single primary column only**; a composite key goes to the database as it is.
- **Every write goes through `persist`**, which answers a unique violation with `EntityConflictError`; a write that skips it surfaces the driver error.
- **On postgres a failed write aborts the transaction**, which then rejects even when the callback caught the error; recover with a nested `join: false`, one at a time. No automatic savepoint per write: parallel writes would overlap them, and queued ones outlive the rollback and commit.
- **Extension (`extendOne`, `extendMany`) never runs on `findOneBy` / `findManyBy`**: a write loads through them and would save what was added.
- **`checkUniqueness` and `validateRelations` read on the connection of the repository**: typeorm-extension takes a `DataSource` only, so they get `bindDataSource(manager)`. Passing the plain `DataSource` misses the writes of the transaction and deadlocks when as many transactions as the pool has connections check at once.
- **`restrictQuery` narrows the reads by a query or a name: `findMany`, `findOneWithQuery` and the name lookups.** `findOneById`, `findOneBy` and `findManyBy` stay outside of it, so a repository that must hide rows from them overrides these reads too (`TypeormAttributeRepository`).
- **`merge` drops the object of a relation whose reference value the data changes** (`dropOutdatedRelations`): typeorm stores the reference of the object, so the old one would win silently. A value set on the entity without `merge` is not covered.
- **`save` goes through `saveEntity`**: `Repository.save` sets null on the entity for each nullable column it did not carry, and saving that object again erases the stored values.
- **A locking read must not join**: postgres refuses `FOR UPDATE` on an outer join, so `findOneBy` loads eager relations with separate queries.
- **A `where` goes through `defineEntityFilters` of core before rapiq sees it**: `defineFilters` drops an `undefined` value and an empty group, which widens the read.
- **`findOneBy` / `findManyBy` run without the schema and the key resolvers of `options.query`**: rapiq loads every key a resolver serves onto a read without a projection, and a write would store it.
- **A condition on a relation is refused under a lock** (`singleTable` of `applyFilters`) and joined without one.
- **`WhereFiltersAdapter` binds values as typeorm writes them** (transformer, `Date`, case of a uuid): the plain adapter of rapiq binds the UTC digits of a date, which miss the stored row when the process is not in UTC. Text is not folded, a lookup must not match more than its value.
