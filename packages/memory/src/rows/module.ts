/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import { AsyncLocalStorage } from 'node:async_hooks';
import type { EntityRepositoryTransactionOptions, ObjectLiteral } from 'repoly';
import { Table, encodeValues } from '../table';
import type { IMemoryRows } from './types';

/** The rows of one repository alone: no locks, no references, one transaction after the other. */
export class OwnRows<T extends ObjectLiteral = ObjectLiteral> implements IMemoryRows<T> {
    /** A stored row is replaced, never changed: a transaction restores the table alone. */
    private table = new Table<number, T>();

    /** The key of each stored row in the table: the entity may have none. */
    private keys = new Map<T, number>();

    private nextKey = 0;

    /** Set inside the callback of a transaction, which tells a nested call from a concurrent one. */
    private readonly transactionContext = new AsyncLocalStorage<true>();

    private transactionQueue: Promise<unknown> = Promise.resolve();

    all(): T[] {
        return this.table.toArray();
    }

    find(properties: string[], values: ObjectLiteral): T[] {
        return this.table.find(properties, encodeValues(values, properties)).values().toArray();
    }

    isExact(properties: string[]): boolean {
        return this.table.isExact(properties);
    }

    lock(): void {
        // nothing to lock
    }

    claim(): void {
        // nothing to lock
    }

    insert(row: T): void {
        this.set(this.nextKey++, row);
    }

    replace(stored: T, row: T): void {
        const key = this.keys.get(stored)!;

        this.keys.delete(stored);
        this.set(key, row);
    }

    remove(rows: T[]): void {
        for (const row of rows) {
            this.table.delete(this.keys.get(row)!);
            this.keys.delete(row);
        }
    }

    complete(fn: () => void): void {
        fn();
    }

    findReferenced(): undefined {
        return undefined;
    }

    execute<R>(statement: (rows: IMemoryRows<T>) => R): R {
        return statement(this);
    }

    executeSync<R>(statement: (rows: IMemoryRows<T>) => R): R {
        return statement(this);
    }

    async transaction<R>(
        fn: (rows: IMemoryRows<T>) => Promise<R>,
        options: EntityRepositoryTransactionOptions,
    ): Promise<R> {
        if (this.transactionContext.getStore()) {
            return options.join === false ? this.runOrRestore(fn) : fn(this);
        }

        const result = this.transactionQueue.then(
            () => this.transactionContext.run(true, () => this.runOrRestore(fn)),
        );

        this.transactionQueue = result.catch(() => undefined);

        return result;
    }

    batch<R>(fn: (rows: IMemoryRows<T>) => Promise<R>): Promise<R> {
        return fn(this);
    }

    unbatched(): this {
        return this;
    }

    unlocked(): this {
        return this;
    }

    join(): never {
        throw new TypeError('A repository without a store can not join the transaction of another one.');
    }

    private set(key: number, row: T): void {
        this.table.set(key, row);
        this.keys.set(row, key);
    }

    private async runOrRestore<R>(fn: (rows: IMemoryRows<T>) => Promise<R>): Promise<R> {
        const snapshot = this.all();

        try {
            return await fn(this);
        } catch (e) {
            this.table = new Table();
            this.keys = new Map();
            snapshot.forEach((row) => this.insert(row));

            throw e;
        }
    }
}
