/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import { AsyncLocalStorage } from 'node:async_hooks';
import { randomUUID } from 'node:crypto';
import type { IQuery } from '@rapiq/core';
import type {
    EntityRepositoryFindManyResult,
    EntityRepositoryLookupOptions,
    EntityRepositoryTransactionOptions,
    IEntityRepository,
    ObjectLiteral,
} from '@repoly/core';
import { EntityConflictError, isUUID } from '@repoly/core';
import { clone, isEqual } from 'smob';
import type { MemoryEntityRepositoryJoinColumnsHandler, MemoryEntityRepositoryOptions } from './types';

function isUnset(value: unknown): value is null | undefined {
    return value === null || typeof value === 'undefined';
}

/** Copy a row deeply. The row keeps its class, a nested object becomes a plain one. */
function cloneRow<T extends ObjectLiteral>(row: T): T {
    return Object.setPrototypeOf(clone(row), Object.getPrototypeOf(row));
}

/** The properties of data that are not `undefined`. */
function pickDefined(data: ObjectLiteral): ObjectLiteral {
    return Object.fromEntries(Object.entries(data).filter(([, value]) => typeof value !== 'undefined'));
}

/**
 * Rows are copied on every write and read, as a database does: changing an
 * object the caller holds changes no stored row until it is saved.
 */
export class MemoryEntityRepository<T extends ObjectLiteral = ObjectLiteral> implements IEntityRepository<T> {
    /** A stored row is replaced, never changed: a transaction restores the list alone. */
    protected store: T[] = [];

    protected options: MemoryEntityRepositoryOptions<T>;

    protected joinColumnsHandler: MemoryEntityRepositoryJoinColumnsHandler<T> | undefined;

    /** Set inside the callback of a transaction, which tells a nested call from a concurrent one. */
    private readonly transactionContext = new AsyncLocalStorage<true>();

    private transactionQueue: Promise<unknown> = Promise.resolve();

    constructor(options: MemoryEntityRepositoryOptions<T> = {}) {
        this.options = options;
    }

    /**
     * Applies the pagination of the query only. Its filters, sorts, fields and
     * relations are ignored: rows come back whole, in insertion order.
     */
    async findMany(query: IQuery): Promise<EntityRepositoryFindManyResult<T>> {
        const { limit, offset } = query.pagination;
        const start = offset ?? 0;
        const end = typeof limit === 'undefined' ? undefined : start + limit;

        return {
            data: this.store.slice(start, end).map(cloneRow),
            meta: {
                total: this.store.length,
                limit,
                offset,
            },
        };
    }

    async findOneById(id: string): Promise<T | null> {
        return this.findOneBy({ id });
    }

    async findOneByName(name: string, options: EntityRepositoryLookupOptions = {}): Promise<T | null> {
        const { nameColumn = 'name', scopeColumns = [] } = this.options;
        const { scope = {} } = options;
        const unknown = Object.keys(scope).find((column) => !scopeColumns.includes(column));

        if (typeof unknown !== 'undefined') {
            throw new TypeError(`The column ${unknown} is no scope column of the ${this.options.entity ?? 'entity'}.`);
        }

        const isUnresolved = Object.values(scope).some((value) => typeof value === 'undefined');

        return isUnresolved ? null : this.findOneBy({ ...scope, [nameColumn]: name });
    }

    async findOneByIdOrName(idOrName: string, options?: EntityRepositoryLookupOptions): Promise<T | null> {
        // a name may be shaped like an id
        return await this.findOneById(idOrName) ?? this.findOneByName(idOrName, options);
    }

    async findManyBy(where: Record<string, any>): Promise<T[]> {
        this.assertWhere(where);

        return this.store
            .filter((row) => this.matchesWhere(row, where))
            .map(cloneRow);
    }

    async findOneBy(where: Record<string, any>): Promise<T | null> {
        this.assertWhere(where);

        const row = this.store.find((el) => this.matchesWhere(el, where));

        return row ? cloneRow(row) : null;
    }

    create(data: Partial<T>): T {
        return { ...data } as unknown as T;
    }

    merge(entity: T, data: Partial<T>): T {
        return Object.assign(entity, pickDefined(data));
    }

    /** An update keeps the stored value of a column that is absent or `undefined` in the entity. */
    async save(entity: T): Promise<T> {
        const index = this.findIndex(entity);
        const stored = this.store[index];

        if (!stored) {
            return this.append(entity, isUnset(entity.id));
        }

        const row: T = Object.assign(cloneRow(stored), clone(pickDefined(entity)));

        this.assertIndexed(row, row.id);
        this.store[index] = row;

        return entity;
    }

    async insert(entity: T): Promise<T> {
        return this.append(entity);
    }

    async remove(entity: T): Promise<void> {
        if (!this.isMatchableId(entity.id)) {
            return;
        }

        const index = this.findIndex(entity);

        if (index !== -1) {
            this.store.splice(index, 1);
        }
    }

    async validateJoinColumns(data: Partial<T>): Promise<void> {
        await this.joinColumnsHandler?.(data);
    }

    /** Set what `validateJoinColumns` runs. It accepts everything by default. */
    onValidateJoinColumns(handler: MemoryEntityRepositoryJoinColumnsHandler<T>): void {
        this.joinColumnsHandler = handler;
    }

    /**
     * Stricter than the unique index `save` and `insert` act as: an unset
     * column equals another unset one, unless the whole key is unset.
     */
    async checkUniqueness(data: Partial<T>, existing?: T): Promise<void> {
        const row = { ...existing, ...pickDefined(data) };
        const keys = this.uniqueKeys.filter((columns) => columns.some((column) => !isUnset(row[column])));

        this.assertKeysFree(keys, row, existing?.id);
    }

    /**
     * Restores the rows when `fn` throws. Transactions of one repository run
     * one after the other, but are not isolated from writes outside of them:
     * a rollback undoes those as well. `lock` has no effect.
     *
     * With `join: false` a nested call undoes its own writes when it throws; a
     * joined one leaves that to the transaction it runs in.
     *
     * Never open transactions on two repositories in opposite order from
     * concurrent flows: each waits in the queue of the other one forever.
     */
    async transaction<R>(
        fn: (repository: this) => Promise<R>,
        options: EntityRepositoryTransactionOptions = {},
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

    getAll(): T[] {
        return this.store.map(cloneRow);
    }

    clear(): void {
        this.store = [];
    }

    /**
     * Store rows synchronously, completed by the `defaults`.
     *
     * @throws EntityConflictError when the id or a unique key is already stored.
     */
    seed(entities: Partial<T>[]): T[];

    seed(entity: Partial<T>): T;

    seed(input: Partial<T> | Partial<T>[]): T | T[] {
        if (Array.isArray(input)) {
            return input.map((data) => this.seed(data));
        }

        return this.append(this.create(input));
    }

    private async runOrRestore<R>(fn: (repository: this) => Promise<R>): Promise<R> {
        const snapshot = [...this.store];

        try {
            return await fn(this);
        } catch (e) {
            this.store = snapshot;

            throw e;
        }
    }

    /**
     * Store a new row, completed as a database does by the defaults and an id,
     * and set on the entity what it did not carry. `fillNull` is false for a
     * save under an own id: the entity it answers leaves out a column that is
     * null, since it can not be told from an update there.
     */
    private append(entity: T, fillNull: boolean = true): T {
        const missing = Object.entries({ ...this.options.defaults, id: randomUUID() })
            .filter(([column]) => (column === 'id' ? isUnset(entity.id) : typeof entity[column] === 'undefined'));
        const row: T = Object.assign(cloneRow(entity), clone(Object.fromEntries(missing)));

        this.assertInsertable(row);
        this.store.push(row);

        return Object.assign(
            entity,
            clone(Object.fromEntries(missing.filter(([, value]) => fillNull || value !== null))),
        );
    }

    private findIndex(entity: T): number {
        return this.store.findIndex((row) => row.id === entity.id);
    }

    private assertInsertable(entity: T): void {
        const index = this.findIndex(entity);

        if (index !== -1) {
            throw this.createConflictError();
        }

        this.assertIndexed(entity);
    }

    /** Check a row as a SQL unique index does: a key with an unset column is not checked. */
    private assertIndexed(row: ObjectLiteral, ownId?: unknown): void {
        const keys = this.uniqueKeys.filter((columns) => columns.every((column) => !isUnset(row[column])));

        this.assertKeysFree(keys, row, ownId);
    }

    /** Check keys of a row against every stored one but `ownId`. Unset columns are equal. */
    private assertKeysFree(keys: string[][], row: ObjectLiteral, ownId?: unknown): void {
        const others = this.store.filter((other) => isUnset(ownId) || other.id !== ownId);
        const isTaken = keys.some((columns) => others.some((other) => (
            columns.every((column) => isEqual(other[column] ?? null, row[column] ?? null))
        )));

        if (isTaken) {
            throw this.createConflictError();
        }
    }

    private get uniqueKeys(): string[][] {
        return this.options.uniqueKeys ?? [];
    }

    private createConflictError(): EntityConflictError {
        return new EntityConflictError({ entity: this.options.entity });
    }

    private assertWhere(where: Record<string, any>): void {
        const key = Object.keys(where).find((column) => typeof where[column] === 'undefined');

        if (typeof key !== 'undefined') {
            throw new TypeError(`The condition on ${key} is undefined.`);
        }
    }

    private isMatchableId(id: unknown): boolean {
        const { isId = isUUID } = this.options;

        return typeof id !== 'string' || isId(id);
    }

    private matchesWhere(row: T, where: Record<string, any>): boolean {
        if ('id' in where && !this.isMatchableId(row.id)) {
            return false;
        }

        return Object.entries(where).every(([column, value]) => {
            if (value === null) {
                return isUnset(row[column]);
            }

            if (Array.isArray(value)) {
                return value.some((el) => isEqual(row[column], el));
            }

            return isEqual(row[column], value);
        });
    }
}
