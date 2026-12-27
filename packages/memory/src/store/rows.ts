/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import type { EntityRepositoryLockMode, EntityRepositoryTransactionOptions, ObjectLiteral } from 'repoly';
import { EntityRelationError } from 'repoly';
import type { IMemoryRows } from '../rows';
import { encodeKey, encodeValues } from '../table';
import { LockMode, READ_LOCKS } from './constants';
import { LockBlocked } from './lock-blocked';
import type { StoreState } from './state';
import type { MemoryTransaction } from './transaction';
import type {
    MemoryEntityDefinition,
    MemoryEntityReference,
    ReferenceCheck,
    StoreRowsBinding,
    TransactionScope,
} from './types';

/**
 * The rows of one entity of a store, bound to a transaction or not. Without
 * one a read answers the committed rows, and each statement runs in a
 * transaction of its own.
 *
 * A statement is synchronous. It takes its locks on the way, and the first
 * one it can not get ends it: its writes are undone, it waits, and runs again
 * from the start on the rows as they are then. So no condition, unique key or
 * reference is judged by a row another open transaction may still change.
 */
export class StoreRows<T extends ObjectLiteral = ObjectLiteral> implements IMemoryRows<T> {
    private readonly state: StoreState;

    private readonly definition: MemoryEntityDefinition;

    private readonly binding: StoreRowsBinding;

    /** The checks of the statement that runs, undefined between two. */
    private checks: ReferenceCheck[] | undefined;

    private completions: (() => void)[] = [];

    constructor(state: StoreState, definition: MemoryEntityDefinition, binding: StoreRowsBinding = { lock: 'none' }) {
        this.state = state;
        this.definition = definition;
        this.binding = binding;
    }

    all(): T[] {
        return this.state.getRows(this.definition.entity, this.findTransaction()) as T[];
    }

    find(properties: string[], values: ObjectLiteral): T[] {
        return this.state.findRows(
            this.definition.entity,
            properties,
            encodeValues(values, properties),
            this.findTransaction(),
        ) as T[];
    }

    isExact(properties: string[]): boolean {
        return this.state.isExact(this.definition.entity, properties, this.findTransaction());
    }

    lock(row: T, mode: EntityRepositoryLockMode = this.binding.lock): void {
        if (mode !== 'none') {
            this.lockRow(this.definition, row, READ_LOCKS[mode]);
        }
    }

    claim(row: T, stored?: T): void {
        const changed = this.getChangedKeys(row, stored);
        const isKeyKept = !!stored && changed.length === 0;

        this.lockRow(this.definition, stored ?? row, isKeyKept ? LockMode.NO_KEY_UPDATE : LockMode.UPDATE);
        this.lockValues(changed, row);

        if (stored) {
            // the values it frees may come back with a rollback
            this.lockValues(changed, stored);
        }
    }

    insert(row: T): void {
        this.write(row);
    }

    replace(stored: T, row: T): void {
        this.write(row, stored);

        if (this.getChangedKeys(row, stored).length > 0) {
            this.checks!.push({ removed: stored });
        }
    }

    remove(rows: T[]): void {
        const {
            entity, 
            primaryProperties, 
            uniqueProperties, 
        } = this.definition;

        for (const row of rows) {
            this.lockRow(this.definition, row, LockMode.UPDATE);
            this.lockValues(uniqueProperties, row);
            this.getTransaction().write(entity, encodeKey(row, primaryProperties)!, null);
            this.checks!.push({ removed: row });
        }
    }

    complete(fn: () => void): void {
        this.completions.push(fn);
    }

    findReferenced(relation: string, data: ObjectLiteral): ObjectLiteral | undefined {
        const reference = this.definition.references.find((el) => el.relation === relation)!;
        const key = encodeKey(data, Object.keys(reference.properties), true);

        return key ? this.findTarget(reference, key) : undefined;
    }

    async execute<R>(statement: (rows: IMemoryRows<T>) => R): Promise<R> {
        if (!this.binding.scope) {
            return this.transaction(async (rows) => rows.execute(statement));
        }

        for (;;) {
            try {
                return this.attempt(statement);
            } catch (e) {
                if (!(e instanceof LockBlocked)) {
                    throw e;
                }

                await this.state.locks.wait(this.binding.scope, e.lock, e.mode);
            }
        }
    }

    /** @throws Error when another transaction holds a lock it needs. */
    executeSync<R>(statement: (rows: IMemoryRows<T>) => R): R {
        const transaction = this.binding.scope ? undefined : this.state.begin(this.definition.entity);
        const rows = transaction ? this.bind({ scope: { transaction } }) : this;

        try {
            const output = rows.attempt(statement);

            if (transaction) {
                this.state.commit(transaction);
            }

            return output;
        } catch (e) {
            if (e instanceof LockBlocked) {
                const error = new Error(
                    `The rows of the ${this.definition.entity} are locked by an open transaction, and a synchronous write can not wait for it.`,
                    { cause: e },
                );

                rows.fail(error);

                throw error;
            }

            throw e;
        } finally {
            if (transaction && !transaction.isEnded) {
                this.state.end(transaction);
            }
        }
    }

    async transaction<R>(
        fn: (rows: IMemoryRows<T>) => Promise<R>,
        options: EntityRepositoryTransactionOptions = {},
    ): Promise<R> {
        const { scope: parent } = this.binding;
        const { lock = this.binding.lock } = options;

        if (!parent) {
            return this.runTransaction(fn, lock);
        }

        const transaction = this.assertOpen(parent);

        if (options.join !== false) {
            return fn(this.bind({ lock }));
        }

        const scope: TransactionScope = { transaction, parent };
        const mark = transaction.mark();

        try {
            const output = await fn(this.bind({
                scope, 
                lock, 
                batch: undefined, 
            }));

            // the callback may have caught what broke it
            this.assertOpen(scope);

            return output;
        } catch (e) {
            transaction.undo(mark);

            throw e;
        } finally {
            scope.isEnded = true;
            this.state.locks.abandon(scope, new TypeError('The transaction ended before the call got its lock.'));
        }
    }

    /**
     * When it fails, references of what it wrote may be unchecked, so
     * nothing of the transaction (or the savepoint) it runs in can be kept.
     */
    async batch<R>(fn: (rows: IMemoryRows<T>) => Promise<R>): Promise<R> {
        const { scope, batch } = this.binding;

        if (!scope) {
            return this.transaction((rows) => rows.batch(fn));
        }

        if (batch) {
            return fn(this);
        }

        const checks: ReferenceCheck[] = [];
        const last = this.bind({});

        try {
            const output = await fn(this.bind({ batch: checks }));

            await last.execute(() => {
                last.checks!.push(...checks);
            });

            return output;
        } catch (e) {
            scope.failure ??= { reason: e };

            throw e;
        }
    }

    unbatched(): StoreRows<T> {
        return this.bind({ batch: undefined });
    }

    unlocked(): StoreRows<T> {
        return this.bind({ lock: 'none' });
    }

    join(rows: IMemoryRows<any>): StoreRows<T> {
        if (!(rows instanceof StoreRows) || rows.state !== this.state) {
            throw new TypeError(`The ${this.definition.entity} can only join a transaction of its own store.`);
        }

        const { scope, lock } = rows.binding;

        if (!scope) {
            throw new TypeError('The repository to join is not bound to a transaction: pass the one a callback of transaction gets.');
        }

        this.assertOpen(scope);

        return this.bind({
            scope, 
            lock, 
            batch: undefined, 
        });
    }

    private bind(binding: Partial<StoreRowsBinding>): StoreRows<T> {
        return new StoreRows<T>(this.state, this.definition, { ...this.binding, ...binding });
    }

    private async runTransaction<R>(
        fn: (rows: IMemoryRows<T>) => Promise<R>,
        lock: EntityRepositoryLockMode,
    ): Promise<R> {
        const scope: TransactionScope = { transaction: this.state.begin(this.definition.entity) };

        try {
            const output = await fn(this.bind({ scope, lock }));

            // the callback may have caught what broke it
            this.assertOpen(scope);
            this.state.commit(scope.transaction);

            return output;
        } finally {
            if (!scope.transaction.isEnded) {
                this.state.end(scope.transaction);
            }
        }
    }

    /** Run a statement once: its writes are undone when it fails, or needs a lock another transaction holds. */
    private attempt<R>(statement: (rows: IMemoryRows<T>) => R): R {
        const transaction = this.getTransaction();

        // a statement within another one is a part of it
        if (this.checks) {
            return statement(this);
        }

        const mark = transaction.mark();
        const checks: ReferenceCheck[] = [];

        this.checks = checks;
        this.completions = [];

        try {
            const output = statement(this);

            if (this.binding.batch) {
                this.binding.batch.push(...checks);
            } else {
                this.verify(checks);
            }

            this.completions.forEach((fn) => fn());

            return output;
        } catch (e) {
            transaction.undo(mark);

            // that one is no failure yet: the statement may wait and run again
            if (!(e instanceof LockBlocked)) {
                this.fail(e);
            }

            throw e;
        } finally {
            this.checks = undefined;
        }
    }

    /** With `abortOnFailure` a refused statement ends the transaction, or the savepoint. */
    private fail(reason: unknown): void {
        if (this.state.options.abortOnFailure) {
            this.binding.scope!.failure ??= { reason };
        }
    }

    private write(row: T, stored?: T): void {
        const {
            entity, 
            primaryProperties, 
            references, 
        } = this.definition;
        const key = encodeKey(row, primaryProperties)!;

        for (const reference of references) {
            const properties = Object.keys(reference.properties);
            const value = encodeKey(row, properties, true);

            // the object of a relation is no property of the row
            delete (row as ObjectLiteral)[reference.relation];

            if (value && (!stored || value !== encodeKey(stored, properties, true))) {
                this.checks!.push({ key, reference });
            }
        }

        this.getTransaction().write(entity, key, row);
    }

    /** @throws EntityRelationError when a reference does not hold. */
    private verify(checks: ReferenceCheck[]): void {
        for (const check of checks) {
            if ('removed' in check) {
                this.verifyRemoved(check.removed);
            } else {
                this.verifyReference(check.key, check.reference);
            }
        }
    }

    private verifyReference(rowKey: string, reference: MemoryEntityReference): void {
        const { entity } = this.definition;
        const row = this.state.getRow(entity, rowKey, this.getTransaction());
        const key = row && encodeKey(row, Object.keys(reference.properties), true);

        if (!key) {
            return;
        }

        const target = this.findTarget(reference, key);

        if (!target) {
            throw new EntityRelationError({
                entity,
                relation: reference.relation,
                message: `The ${reference.relation} of the ${entity} does not exist.`,
            });
        }

        // it stays until the transaction ends, and one that is being removed is waited for
        this.lockRow(this.state.getDefinition(reference.entity), target, LockMode.KEY_SHARE);
    }

    private verifyRemoved(removed: ObjectLiteral): void {
        const { entity } = this.definition;

        for (const { owner, reference } of this.state.getReferencesTo(entity)) {
            const key = encodeKey(removed, Object.values(reference.properties) as string[]);

            if (!key || this.findTarget(reference, key)) {
                continue;
            }

            const [referring] = this.state.findRows(owner, Object.keys(reference.properties), key, this.getTransaction(), true);

            if (referring) {
                // one that is being removed as well is waited for
                this.lockRow(this.state.getDefinition(owner), referring, LockMode.KEY_SHARE);

                throw new EntityRelationError({
                    entity,
                    relation: reference.relation,
                    message: `The ${entity} is still referred to by the ${owner} (${reference.relation}).`,
                });
            }
        }
    }

    private findTarget({ entity, properties }: MemoryEntityReference, key: string): ObjectLiteral | undefined {
        this.state.getDefinition(entity);

        return this.state.findRows(entity, Object.values(properties) as string[], key, this.findTransaction())[0];
    }

    /** The unique keys whose values differ between the two rows, all of them without a stored one. */
    private getChangedKeys(row: T, stored?: T): string[][] {
        return this.definition.uniqueProperties
            .filter((properties) => !stored || encodeKey(row, properties) !== encodeKey(stored, properties));
    }

    private lockRow({ entity, primaryProperties }: MemoryEntityDefinition, row: ObjectLiteral, mode: LockMode): void {
        this.acquire([entity, encodeKey(row, primaryProperties)], mode);
    }

    private lockValues(keys: string[][], row: T): void {
        for (const properties of keys) {
            const value = encodeKey(row, properties);

            if (value) {
                this.acquire([this.definition.entity, properties, value], LockMode.UPDATE);
            }
        }
    }

    private acquire(name: unknown[], mode: LockMode): void {
        const lock = JSON.stringify(name);

        if (!this.state.locks.acquire(this.getTransaction(), lock, mode)) {
            throw new LockBlocked(lock, mode);
        }
    }

    private findTransaction(): MemoryTransaction | undefined {
        return this.binding.scope && this.assertOpen(this.binding.scope);
    }

    private getTransaction(): MemoryTransaction {
        return this.assertOpen(this.binding.scope!);
    }

    /** @throws the error that broke the transaction, or a TypeError once it has ended. */
    private assertOpen(scope: TransactionScope): MemoryTransaction {
        const { transaction } = scope;

        if (transaction.aborted) {
            throw transaction.aborted;
        }

        for (let current: TransactionScope | undefined = scope; current; current = current.parent) {
            if (transaction.isEnded || current.isEnded) {
                throw new TypeError(`The transaction of the ${this.definition.entity} has ended.`);
            }

            if (current.failure) {
                throw current.failure.reason;
            }
        }

        return transaction;
    }
}
