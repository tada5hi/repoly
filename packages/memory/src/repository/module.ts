/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import { AsyncLocalStorage } from 'node:async_hooks';
import { randomUUID } from 'node:crypto';
import { applyQuery, compileFilters } from '@rapiq/adapter-memory';
import type {
    FiltersBuildInput,
    ICondition,
    IFilters,
    IQuery,
    QueryBuildInput,
} from '@rapiq/core';
import {
    AdapterError,
    FilterFieldOperator,
    Query,
    and,
    eq,
    inArray,
    isFilter,
    isFilters,
    isGroupedQuery,
} from '@rapiq/core';
import type {
    EntityRepositoryByIdOptions,
    EntityRepositoryChunkOptions,
    EntityRepositoryFindManyResult,
    EntityRepositoryLookupOptions,
    EntityRepositoryRemoveManyByOptions,
    EntityRepositoryTransactionOptions,
    EntityRepositoryUpsertManyOptions,
    EntityRepositoryUpsertOptions,
    IEntityRepository,
    ObjectLiteral,
} from 'repoly';
import {
    EntityConflictError,
    EntityValidationError,
    defineEntityFilters,
    defineEntityQuery,
    defineEntityRemovalFilters,
    dropUnmatchableIds,
    isUUID,
    resolveChunkSize,
    resolveEntityPatch,
    resolveUpsertKey,
} from 'repoly';
import { clone, isEqual } from 'smob';
import type { MemoryEntityRepositoryOptions, MemoryEntityRepositoryRelationsHandler } from './types';

/** The operators that compare the primary property with an id. */
const ID_OPERATORS: string[] = [
    FilterFieldOperator.EQUAL,
    FilterFieldOperator.NOT_EQUAL,
    FilterFieldOperator.IN,
    FilterFieldOperator.NOT_IN,
];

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

    protected relationsHandler: MemoryEntityRepositoryRelationsHandler<T> | undefined;

    /** Set inside the callback of a transaction, which tells a nested call from a concurrent one. */
    private readonly transactionContext = new AsyncLocalStorage<true>();

    private transactionQueue: Promise<unknown> = Promise.resolve();

    constructor(options: MemoryEntityRepositoryOptions<T> = {}) {
        this.options = options;
    }

    /**
     * Applies the filters, the sorts and the pagination of the query. Its
     * fields and relations are ignored: rows come back whole. A grouped query
     * is refused, as a database repository does.
     */
    async findMany(query?: QueryBuildInput<T> | IQuery): Promise<EntityRepositoryFindManyResult<T>> {
        const input = defineEntityQuery<T>(query);

        if (isGroupedQuery(input)) {
            throw AdapterError.featureUnsupported('groups');
        }

        const {
            filters,
            sorts,
            pagination,
        } = input;
        const output = applyQuery<T>(new Query({
            filters,
            sorts,
            pagination,
        }), this.store);

        return {
            data: output.data.map(cloneRow),
            meta: { total: output.total, ...output.pagination },
        };
    }

    async findOneById(id: string): Promise<T | null> {
        const { primaryProperty } = this;

        if (!primaryProperty) {
            throw new TypeError(
                `A lookup by id requires a single primary property, the ${this.options.entity ?? 'entity'} has ${this.primaryProperties.length}.`,
            );
        }

        return this.findOneBy(eq(primaryProperty, id));
    }

    async findOneByName(name: string, options: EntityRepositoryLookupOptions = {}): Promise<T | null> {
        const { nameProperty = 'name', scopeProperties = [] } = this.options;
        const { scope = {} } = options;
        const unknown = Object.keys(scope).find((property) => !scopeProperties.includes(property));

        if (typeof unknown !== 'undefined') {
            throw new TypeError(`The property ${unknown} is no scope property of the ${this.options.entity ?? 'entity'}.`);
        }

        const isUnresolved = Object.values(scope).some((value) => typeof value === 'undefined');

        if (isUnresolved) {
            return null;
        }

        // no record: an object in the scope is a value, never operators
        return this.findOneBy(and(...Object.entries({ ...scope, [nameProperty]: name }).map(([property, value]) => (
            Array.isArray(value) ? inArray(property, value) : eq(property, value)
        ))));
    }

    async findOneByIdOrName(idOrName: string, options?: EntityRepositoryLookupOptions): Promise<T | null> {
        // a name may be shaped like an id
        const entity = this.primaryProperty ? await this.findOneById(idOrName) : null;

        return entity ?? this.findOneByName(idOrName, options);
    }

    async findManyBy(where: FiltersBuildInput<T> | ICondition): Promise<T[]> {
        return this.store
            .filter(this.compileWhere(where))
            .map(cloneRow);
    }

    async findOneBy(where: FiltersBuildInput<T> | ICondition): Promise<T | null> {
        const row = this.store.find(this.compileWhere(where));

        return row ? cloneRow(row) : null;
    }

    create(data: Partial<T>): T {
        return { ...data } as unknown as T;
    }

    merge(entity: T, data: Partial<T>): T {
        return Object.assign(entity, pickDefined(data));
    }

    /** An update keeps the stored value of a property that is absent or `undefined` in the entity. */
    async save(entity: T): Promise<T> {
        const index = this.findIndex(entity);
        const stored = this.store[index];

        if (!stored) {
            return this.append(entity, !this.hasPrimaryKey(entity));
        }

        const row: T = Object.assign(cloneRow(stored), clone(pickDefined(entity)));

        this.assertIndexed(row, row);
        this.store[index] = row;

        return entity;
    }

    async insert(entity: T): Promise<T> {
        // completed and answered in place of the argument, which stays as it was
        return this.append(cloneRow(entity));
    }

    async upsert(entity: T, options: EntityRepositoryUpsertOptions<T> = {}): Promise<T> {
        const key = this.resolveKey(options.by);
        // a property the entity leaves out gets its default, also in the key
        const values = { ...this.options.defaults, ...pickDefined(entity) };
        const isKeyed = key.every((property) => !isUnset(values[property]));
        const index = isKeyed ?
            this.store.findIndex((row) => key.every((property) => isEqual(row[property], values[property]))) :
            -1;
        const stored = this.store[index];

        if (!stored) {
            return this.append(cloneRow(entity));
        }

        const row: T = Object.assign(
            // of the class of the entity, without what it leaves out
            Object.create(Object.getPrototypeOf(entity)),
            clone({
                ...values,
                ...Object.fromEntries(this.primaryProperties.map((property) => [property, stored[property]])),
            }),
        );

        this.assertIndexed(row, row);
        this.store[index] = row;

        return cloneRow(row);
    }

    /** Runs `upsert` per entity in a transaction. The chunk size is checked, but has no effect. */
    async upsertMany(entities: T[], options: EntityRepositoryUpsertManyOptions<T> = {}): Promise<T[]> {
        resolveChunkSize(options);
        // also without an entity
        this.resolveKey(options.by);

        return this.transaction(async (repository) => {
            const output: T[] = [];

            for (const entity of entities) {
                output.push(await repository.upsert(entity, options));
            }

            return output;
        });
    }

    /**
     * A key of the patch the rows do not store is refused only when
     * `options.properties` is set; without it every key but the primary
     * property is stored.
     *
     * `load` has no effect: the repository has no hook for an update and no
     * subscriber, and `save` does nothing for an entity that this write
     * leaves out. An override of `save` in a subclass is not run, with
     * either value.
     */
    // eslint-disable-next-line @typescript-eslint/no-unused-vars -- the signature of the contract
    async updateById(id: string, patch: Partial<T>, _options?: EntityRepositoryByIdOptions): Promise<boolean> {
        const index = this.findIndexById(id, 'An update');
        const values = resolveEntityPatch<T>(patch, (property) => (
            property !== this.primaryProperty && this.isProperty(property)
        ));
        const stored = this.store[index];

        if (!stored) {
            return false;
        }

        if (Object.keys(values).length > 0) {
            const row: T = Object.assign(cloneRow(stored), clone(values));

            this.assertIndexed(row, row);
            this.store[index] = row;
        }

        return true;
    }

    /**
     * `load` matters with an override of `beforeRemove` only. By default
     * the row is then read and removed in a transaction (the open one is
     * joined), and the hook runs for it in between: of several callers one
     * gets `true` and runs the hook, the others wait for the transaction
     * and find no row. With `load: false` the row is removed without the
     * hook and without a transaction, as without an override.
     *
     * An override of `remove` in a subclass is not run, with either value.
     */
    async removeById(id: string, options: EntityRepositoryByIdOptions = {}): Promise<boolean> {
        const find = () => this.findIndexById(id, 'A removal');

        // the rules for the id, before a transaction is waited for
        find();

        return this.removeRow(find, options.load !== false);
    }

    /** Runs `beforeRemove` for the stored row, in a transaction with the removal, when it is overridden. */
    async remove(entity: T): Promise<void> {
        if (this.isMatchable(entity)) {
            await this.removeRow(() => this.findIndex(entity));
        }
    }

    /**
     * Runs `save` per entity in a transaction, and waits for an open one of
     * another flow. The chunk size is checked, but has no effect.
     */
    async saveMany(entities: T[], options?: EntityRepositoryChunkOptions): Promise<T[]> {
        resolveChunkSize(options);

        return this.transaction(async (repository) => {
            const output: T[] = [];

            for (const entity of entities) {
                output.push(await repository.save(entity));
            }

            return output;
        });
    }

    /**
     * Runs `remove` per entity in a transaction, and with it `beforeRemove`
     * for each stored row before that row is removed. The chunk size is
     * checked, but has no effect.
     */
    async removeMany(entities: T[], options?: EntityRepositoryChunkOptions): Promise<void> {
        resolveChunkSize(options);

        await this.transaction(async (repository) => {
            for (const entity of entities) {
                await repository.remove(entity);
            }
        });
    }

    /**
     * `load` matters with an override of `beforeRemove` only, which by
     * default runs for each matching row before that row is removed, in one
     * transaction.
     */
    async removeManyBy(
        where: FiltersBuildInput<T> | ICondition,
        options: EntityRepositoryRemoveManyByOptions = {},
    ): Promise<number> {
        const matches = this.compileFilters(defineEntityRemovalFilters<T>(where));

        if (options.load === false || !this.isRemovalHooked) {
            const kept = this.store.filter((row) => !matches(row));
            const count = this.store.length - kept.length;

            this.store = kept;

            return count;
        }

        return this.transaction(async (repository) => {
            let count = 0;

            for (const row of repository.store.filter(matches)) {
                count += await repository.removeRow(() => repository.findIndex(row)) ? 1 : 0;
            }

            return count;
        });
    }

    async validateRelations(data: Partial<T>): Promise<void> {
        await this.relationsHandler?.(data);
    }

    /**
     * Set what `validateRelations` runs. It accepts everything by default: the
     * repository knows no other entity, and no write of it refuses a
     * reference. Throw `EntityRelationError` from the handler for a missing
     * entity, as the database repositories do.
     */
    onValidateRelations(handler: MemoryEntityRepositoryRelationsHandler<T>): void {
        this.relationsHandler = handler;
    }

    /**
     * Stricter than the unique index `save` and `insert` act as: an unset
     * property equals another unset one, unless the whole key is unset.
     */
    async checkUniqueness(data: Partial<T>, existing?: T): Promise<void> {
        const row = { ...existing, ...pickDefined(data) };
        const keys = this.uniqueProperties.filter((properties) => properties.some((property) => !isUnset(row[property])));

        this.assertKeysFree(keys, row, existing);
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
     * @throws EntityConflictError when the primary key or a unique key is already stored.
     */
    seed(entities: Partial<T>[]): T[];

    seed(entity: Partial<T>): T;

    seed(input: Partial<T> | Partial<T>[]): T | T[] {
        if (Array.isArray(input)) {
            return input.map((data) => this.seed(data));
        }

        return this.append(this.create(input));
    }

    /**
     * Runs before a row is removed (by `remove`, `removeMany`, and
     * `removeById` unless it is called with `load: false`), e.g. to remove
     * what depends on it. It gets a copy of the row as it is stored, and
     * runs in a transaction with the removal: when it throws, or the
     * transaction fails later, what it wrote through this repository is
     * undone and the row stays. Rows of another repository are not: undo
     * them yourself, or write them last.
     *
     * It gets no second argument, unlike the hook of `@repoly/typeorm`:
     * the repository of a transaction is the repository itself, so write
     * through `this`.
     */
    // eslint-disable-next-line @typescript-eslint/no-unused-vars -- the hook declares what an override receives
    protected async beforeRemove(_entity: T): Promise<void> {
        // nothing by default
    }

    /**
     * Remove the row `find` answers the index of, and answer whether there
     * was one. With an override of `beforeRemove` (and `hook`) the row is
     * read, handed to the hook and removed in one transaction.
     */
    private async removeRow(find: () => number, hook: boolean = true): Promise<boolean> {
        // no transaction without a hook: nothing happens between the read and the removal
        if (!hook || !this.isRemovalHooked) {
            return this.dropRow(find());
        }

        return this.transaction(async (repository) => {
            const stored = repository.store[find()];

            if (!stored) {
                return false;
            }

            await repository.beforeRemove(cloneRow(stored));

            // the hook may have moved the row, and a removal that joined the same transaction may have taken it
            return repository.dropRow(find());
        });
    }

    private get isRemovalHooked(): boolean {
        return this.beforeRemove !== MemoryEntityRepository.prototype.beforeRemove;
    }

    /** @throws TypeError when `by` is no declared key. */
    private resolveKey(by: string[] | undefined): string[] {
        return resolveUpsertKey(by, this.primaryProperties, this.uniqueProperties);
    }

    private dropRow(index: number): boolean {
        if (index === -1) {
            return false;
        }

        this.store.splice(index, 1);

        return true;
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
     * Store a new row, completed as a database does by the defaults and a
     * generated primary key, and set on the entity what it did not carry.
     * `fillNull` is false for a save under an own key: the entity it answers
     * leaves out a property that is null, since it can not be told from an
     * update there.
     */
    private append(entity: T, fillNull: boolean = true): T {
        const { primaryProperty } = this;
        const generated = primaryProperty ? { [primaryProperty]: randomUUID() } : {};
        const missing = Object.entries({ ...this.options.defaults, ...generated })
            .filter(([property]) => (property === primaryProperty ? isUnset(entity[property]) : typeof entity[property] === 'undefined'));
        const row: T = Object.assign(cloneRow(entity), clone(Object.fromEntries(missing)));

        this.assertInsertable(row);
        this.store.push(row);

        return Object.assign(
            entity,
            clone(Object.fromEntries(missing.filter(([, value]) => fillNull || value !== null))),
        );
    }

    private findIndex(entity: T): number {
        return this.store.findIndex((row) => this.isSameRow(row, entity));
    }

    /**
     * The index of the row of an id, -1 when none has it or can have it.
     *
     * @throws TypeError when the primary key is composite, or the id is no string.
     */
    private findIndexById(id: string, action: string): number {
        const { primaryProperty } = this;

        if (!primaryProperty) {
            throw new TypeError(
                `${action} by id requires a single primary property, the ${this.options.entity ?? 'entity'} has ${this.primaryProperties.length}.`,
            );
        }

        if (typeof id !== 'string') {
            throw new TypeError(`The ${primaryProperty} is no string.`);
        }

        if (!this.isId(id)) {
            return -1;
        }

        return this.store.findIndex((row) => isEqual(row[primaryProperty], id));
    }

    private assertInsertable(entity: T): void {
        const missing = this.primaryProperties.filter((property) => isUnset(entity[property]));

        // no conflict: a database refuses null in its primary key
        if (missing.length > 0) {
            throw new EntityValidationError({
                message: `The primary key of the ${this.options.entity ?? 'entity'} misses ${missing.join(', ')}.`,
                property: missing[0],
            });
        }

        const index = this.findIndex(entity);

        if (index !== -1) {
            throw this.createConflictError();
        }

        this.assertIndexed(entity);
    }

    /** Check a row as a SQL unique index does: a key with an unset property is not checked. */
    private assertIndexed(row: ObjectLiteral, own?: ObjectLiteral): void {
        const keys = this.uniqueProperties.filter((properties) => properties.every((property) => !isUnset(row[property])));

        this.assertKeysFree(keys, row, own);
    }

    /** Check keys of a row against every stored one but `own`. Unset properties are equal. */
    private assertKeysFree(keys: string[][], row: ObjectLiteral, own?: ObjectLiteral): void {
        const others = this.store.filter((other) => !own || !this.isSameRow(other, own));
        const isTaken = keys.some((properties) => others.some((other) => (
            properties.every((property) => isEqual(other[property] ?? null, row[property] ?? null))
        )));

        if (isTaken) {
            throw this.createConflictError();
        }
    }

    private get primaryProperties(): string[] {
        return this.options.primaryProperties ?? ['id'];
    }

    /** The only property of the primary key, undefined when it is composite. */
    private get primaryProperty(): string | undefined {
        return this.primaryProperties.length === 1 ? this.primaryProperties[0] : undefined;
    }

    /** Whether a row stores the property, as far as the options say: without `properties` every one is taken. */
    private isProperty(property: string): boolean {
        const { properties } = this.options;

        return !properties || (properties as string[]).includes(property);
    }

    private get uniqueProperties(): string[][] {
        return this.options.uniqueProperties ?? [];
    }

    private createConflictError(): EntityConflictError {
        return new EntityConflictError({ entity: this.options.entity });
    }

    /** Text is compared exactly, as a column without a case-insensitive collation is. */
    private compileWhere(where: FiltersBuildInput<T> | ICondition): (row: T) => boolean {
        return this.compileFilters(defineEntityFilters<T>(where));
    }

    private compileFilters(input: IFilters): (row: T) => boolean {
        const filters = dropUnmatchableIds(input, this.primaryProperty, this.isId);

        if (!filters) {
            return () => false;
        }

        this.assertMatchableIds(filters);

        return compileFilters(filters, { caseSensitive: true });
    }

    /**
     * Refuse an id no row can have where it is not required (below an OR or a
     * NOT, or negated), with the error `@repoly/typeorm` answers for a
     * malformed uuid. `dropUnmatchableIds` took the required ones.
     */
    private assertMatchableIds(condition: ICondition): void {
        if (isFilters(condition)) {
            condition.value.forEach((child) => this.assertMatchableIds(child));

            return;
        }

        if (
            !isFilter(condition) ||
            condition.field !== this.primaryProperty ||
            !ID_OPERATORS.includes(condition.operator)
        ) {
            return;
        }

        const isUnmatchable = [condition.value].flat().some((value) => typeof value === 'string' && !this.isId(value));

        if (isUnmatchable) {
            throw AdapterError.keyValueInvalid(condition.field);
        }
    }

    /** Whether every property of the primary key is set: without one the entity is a new row. */
    private hasPrimaryKey(entity: ObjectLiteral): boolean {
        return this.primaryProperties.length > 0 && this.primaryProperties.every((property) => !isUnset(entity[property]));
    }

    private isSameRow(row: ObjectLiteral, entity: ObjectLiteral): boolean {
        return this.hasPrimaryKey(entity) &&
            this.primaryProperties.every((property) => isEqual(row[property], entity[property]));
    }

    private get isId(): (value: string) => boolean {
        return this.options.isId ?? isUUID;
    }

    /** Whether the single primary property holds a value `isId` accepts. */
    private isMatchable(row: ObjectLiteral): boolean {
        const id = this.primaryProperty && row[this.primaryProperty];

        return typeof id !== 'string' || this.isId(id);
    }
}
