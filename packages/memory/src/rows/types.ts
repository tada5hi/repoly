/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import type { EntityRepositoryLockMode, EntityRepositoryTransactionOptions, ObjectLiteral } from 'repoly';

/**
 * Where a repository keeps its rows: in a list of its own (`OwnRows`), or in
 * a store it shares with others (`StoreRows`).
 *
 * A row handed out is the stored one: it is replaced, never changed, and
 * copied before a caller gets it.
 */
export interface IMemoryRows<T extends ObjectLiteral = ObjectLiteral> {
    /** Every row, as the transaction the rows are bound to sees them. */
    all(): T[];

    /**
     * The rows whose properties equal the ones of `values`, by an index. An
     * unset one equals an unset one.
     */
    find(properties: string[], values: ObjectLiteral): T[];

    /**
     * Whether `find` by text, finite numbers and booleans answers every row a
     * condition matches that compares the properties with them. A row with a
     * list, a date or a bigint in one is found by other values too.
     */
    isExact(properties: string[]): boolean;

    /** Lock a row until the transaction ends. default: the lock of the transaction */
    lock(row: T, mode?: EntityRepositoryLockMode): void;

    /** Lock what a write touches, before its keys are checked. `stored` is the row it replaces. */
    claim(row: T, stored?: T): void;

    insert(row: T): void;

    replace(stored: T, row: T): void;

    remove(rows: T[]): void;

    /** Run `fn` once the statement is not refused any more, before it answers. */
    complete(fn: () => void): void;

    /** The row a reference of the entity names, undefined without one. */
    findReferenced(relation: string, data: ObjectLiteral): ObjectLiteral | undefined;

    /**
     * Run a statement: synchronous, and all or nothing on a store. It runs
     * again from the start after it waited for a lock, so it changes nothing
     * but the rows: anything else belongs in `complete`.
     */
    execute<R>(statement: (rows: IMemoryRows<T>) => R): R | Promise<R>;

    /** `execute` without waiting: a locked row throws. */
    executeSync<R>(statement: (rows: IMemoryRows<T>) => R): R;

    transaction<R>(
        fn: (rows: IMemoryRows<T>) => Promise<R>,
        options: EntityRepositoryTransactionOptions,
    ): Promise<R>;

    /** Run statements that count as one for the references: those are checked at the end. */
    batch<R>(fn: (rows: IMemoryRows<T>) => Promise<R>): Promise<R>;

    /** The same rows outside of a batch. */
    unbatched(): IMemoryRows<T>;

    /** The same rows, whose reads take no lock. */
    unlocked(): IMemoryRows<T>;

    /** These rows, bound to the transaction the other ones are bound to. */
    join(rows: IMemoryRows<any>): IMemoryRows<T>;
}
