/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import type {
    FiltersBuildInput,
    ICondition,
    IQuery,
    QueryBuildInput,
} from '@rapiq/core';

export type ObjectLiteral = Record<string, any>;

/**
 * The pagination actually applied to a list query.
 */
export type EntityRepositoryPaginationMeta = {
    limit?: number,
    offset?: number,
};

export type EntityRepositoryFindManyResult<T> = {
    data: T[],
    meta: EntityRepositoryPaginationMeta & {
        /** Number of matching entities, regardless of the pagination. */
        total: number,
    },
};

/** Narrows a name lookup of `IEntityRepository`. */
export type EntityRepositoryLookupOptions = {
    /**
     * Column name to value the entity has to match besides its name.
     * Absent leaves the lookup open. An `undefined` value (an owner that could
     * not be resolved) matches nothing, a column the repository is not
     * configured to scope by throws a `TypeError`.
     */
    scope?: Record<string, unknown>,
};

export type EntityRepositoryLockMode = 'none' | 'update' | 'no-key-update';

export type EntityRepositoryTransactionOptions = {
    /**
     * Lock taken by single-row reads (`findOneBy`, `findOneById`) inside the
     * callback. default: the lock of the transaction a nested call runs in,
     * else 'none'
     */
    lock?: EntityRepositoryLockMode,
    /**
     * Run in the transaction already open on this repository instead of
     * opening another. A joined callback shares the outer transaction: its
     * writes are discarded only when the outer one rolls back, so an error it
     * throws that the outer callback catches leaves them. default: true
     */
    join?: boolean,
};

/**
 * A read that finds nothing answers `null`, it never throws. The primary key
 * is the one of the entity: a single column of any name, or several.
 */
export interface IEntityRepository<T extends ObjectLiteral = ObjectLiteral> {
    /**
     * A list read for a caller, by a decoded query or by the input `defineQuery`
     * of `@rapiq/core` builds one from. Text is compared without regard to
     * case, as rapiq does by default.
     *
     * @throws TypeError when a filter of a build input is `undefined`, as for
     * `findManyBy`. A decoded query is taken as it is.
     */
    findMany(query?: QueryBuildInput<T> | IQuery): Promise<EntityRepositoryFindManyResult<T>>;

    /**
     * Find by the primary key, which has to be a single column.
     *
     * @throws TypeError when the entity has no single primary column, or when
     * the id is `undefined`, a programming error as for `findOneBy`.
     */
    findOneById(id: string): Promise<T | null>;

    findOneByName(name: string, options?: EntityRepositoryLookupOptions): Promise<T | null>;

    /**
     * By the primary key first, then by name. By name only when the entity has
     * no single primary column. `options` narrow the lookup by name only.
     */
    findOneByIdOrName(idOrName: string, options?: EntityRepositoryLookupOptions): Promise<T | null>;

    /**
     * By a record of field to value, or by a condition built with
     * `@rapiq/core` (`eq`, `or`, `not`, ..., ready filters). In a record a
     * `null` value matches IS NULL, an array matches any of its values, and an
     * object holds operators (`{ $gte: 18 }`) or the fields of a relation. A
     * negated condition matches an unset column too. Text equality is the one
     * of the column, not folded as in `findMany`.
     *
     * Every condition is applied or refused, none is dropped. One that
     * requires the single primary column to equal a value no row can have
     * matches nothing; below an OR or a NOT such a value may be refused.
     *
     * **Never put an unchecked value from outside into a record**: an object
     * is read as operators, so `{ secret: body.secret }` with
     * `{"$ne":"x"}` for the secret matches almost every row. Validate it as a
     * scalar, or pass it through `eq('secret', value)`, which never reads an
     * object as operators.
     *
     * @throws TypeError when `where` is neither a plain object nor a built
     * condition, a value is `undefined`, the value of a built condition looks
     * like operators, or a group or an object holds no condition, before anything is read: dropping it would widen
     * the read. `{}` matches every row.
     */
    findManyBy(where: FiltersBuildInput<T> | ICondition): Promise<T[]>;

    /**
     * Matches like `findManyBy`, and takes no unchecked value from outside in a
     * record either. With the lock of a transaction it reads the
     * row of the entity alone: a condition on a relation may be refused there
     * with a `TypeError`.
     */
    findOneBy(where: FiltersBuildInput<T> | ICondition): Promise<T | null>;

    /** Build an entity without storing it. It gets no primary key: a write may generate a missing one. */
    create(data: Partial<T>): T;

    /** Apply data to an entity without storing it. A column that is `undefined` in `data` is left alone. */
    merge(entity: T, data: Partial<T>): T;

    /**
     * Insert or update by primary key: an entity that misses a column of it is
     * a new row. An update leaves a column alone that is absent or `undefined`
     * in the entity; `null` sets it to null.
     *
     * Answers the entity as passed plus what the database generated (e.g. an
     * update date). A nullable column it did not carry stays absent, so that
     * saving it again changes nothing. A new entity without a primary
     * key carries every column as it is stored.
     *
     * @throws EntityConflictError when a unique key is already stored.
     */
    save(entity: T): Promise<T>;

    /**
     * Insert, never overwrite. The entity answered carries every column as it
     * is stored: a nullable one it did not carry is null.
     *
     * @throws EntityConflictError when the primary key or a unique key is already stored.
     */
    insert(entity: T): Promise<T>;

    /** Removing an entity that is not stored is a no-op. The entity passed keeps its primary key. */
    remove(entity: T): Promise<void>;

    /** Check that the entities the join columns of `data` point to exist. */
    validateJoinColumns(data: Partial<T>): Promise<void>;

    /**
     * Check the unique keys of `data`, leaving out the row of `existing`. A
     * column `data` does not define is taken from `existing`, else it is null.
     *
     * Two null columns are equal here, unless the whole key is null: this
     * refuses a duplicate that a SQL unique index lets through on a write.
     *
     * @throws EntityConflictError when another entity holds one of them.
     */
    checkUniqueness(data: Partial<T>, existing?: T): Promise<void>;

    /**
     * Run `fn` in a transaction, with a repository of the same class bound to
     * it. When `fn` throws, its writes are discarded and the same error is
     * rethrown. A callback that joined an open transaction leaves discarding
     * to that one, see `EntityRepositoryTransactionOptions.join`.
     *
     * After a write failed, the transaction may be unusable, also when `fn`
     * catches the error (it is on postgres). A failure `fn` wants to survive,
     * e.g. a conflict, belongs in a nested transaction with `join: false`.
     * Nested ones of one transaction must not run in parallel: they nest, they
     * do not interleave.
     */
    transaction<R>(
        fn: (repository: this) => Promise<R>,
        options?: EntityRepositoryTransactionOptions,
    ): Promise<R>;
}
