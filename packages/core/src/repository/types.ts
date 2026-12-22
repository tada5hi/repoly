/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import type { IQuery } from '@rapiq/core';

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
    findMany(query: IQuery): Promise<EntityRepositoryFindManyResult<T>>;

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
     * A `null` value matches IS NULL, an array matches any of its values.
     *
     * @throws TypeError when a value is `undefined`, before anything is read:
     * dropping the condition would widen the read.
     */
    findManyBy(where: Record<string, any>): Promise<T[]>;

    /** Matches like `findManyBy`. */
    findOneBy(where: Record<string, any>): Promise<T | null>;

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
