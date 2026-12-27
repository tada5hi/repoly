/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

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
    EntityRelationError,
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
import type { IMemoryRows } from '../rows';
import { readReference } from '../table';
import { createRows, pickRequiredValues } from './helpers';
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
    protected options: MemoryEntityRepositoryOptions<T>;

    protected relationsHandler: MemoryEntityRepositoryRelationsHandler<T> | undefined;

    private readonly rows: IMemoryRows<T>;

    /**
     * @throws TypeError when `references` are declared without a `store`, a
     * `store` is passed without an `entity` or with an empty primary key, a
     * reference names none of the `properties`, or the store knows the entity
     * with other keys or references.
     */
    constructor(options: MemoryEntityRepositoryOptions<T> = {}) {
        this.options = options;
        this.rows = createRows(options);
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
        // every row: it compares text without regard to case, which no index does
        const output = applyQuery<T>(new Query({
            filters,
            sorts,
            pagination,
        }), this.rows.all());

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

        // no record: an object in the scope is a value, never operators. No lock: a lookup by name takes none
        return this.bindRows(this.rows.unlocked()).findOneBy(and(...Object.entries({ ...scope, [nameProperty]: name }).map(([property, value]) => (
            Array.isArray(value) ? inArray(property, value) : eq(property, value)
        ))));
    }

    async findOneByIdOrName(idOrName: string, options?: EntityRepositoryLookupOptions): Promise<T | null> {
        // a name may be shaped like an id
        const entity = this.primaryProperty ? await this.findOneById(idOrName) : null;

        return entity ?? this.findOneByName(idOrName, options);
    }

    async findManyBy(where: FiltersBuildInput<T> | ICondition): Promise<T[]> {
        const filters = defineEntityFilters<T>(where);

        return this.selectRows(filters)
            .filter(this.compileFilters(filters))
            .map(cloneRow);
    }

    async findOneBy(where: FiltersBuildInput<T> | ICondition): Promise<T | null> {
        const filters = defineEntityFilters<T>(where);
        const matches = this.compileFilters(filters);

        return this.runStatement((repository) => {
            const { rows } = repository;
            const row = repository.selectRows(filters).find(matches);

            if (!row) {
                return null;
            }

            rows.lock(row);

            return cloneRow(row);
        });
    }

    create(data: Partial<T>): T {
        return { ...data } as unknown as T;
    }

    merge(entity: T, data: Partial<T>): T {
        return Object.assign(entity, pickDefined(data));
    }

    /** An update keeps the stored value of a property that is absent or `undefined` in the entity. */
    async save(entity: T): Promise<T> {
        return this.runStatement((repository) => {
            const stored = repository.findRow(entity);

            if (!stored) {
                return repository.append(entity, !this.hasPrimaryKey(entity));
            }

            repository.replace(stored, Object.assign(cloneRow(stored), clone(pickDefined(entity))));

            return entity;
        });
    }

    async insert(entity: T): Promise<T> {
        // completed and answered in place of the argument, which stays as it was
        return this.runStatement((repository) => repository.append(cloneRow(entity)));
    }

    async upsert(entity: T, options: EntityRepositoryUpsertOptions<T> = {}): Promise<T> {
        const key = this.resolveKey(options.by);
        // a property the entity leaves out gets its default, also in the key
        const values = { ...this.options.defaults, ...pickDefined(entity) };
        const isKeyed = key.every((property) => !isUnset(values[property]));

        return this.runStatement((repository) => {
            const stored = isKeyed ? repository.rows.find(key, values)[0] : undefined;

            if (!stored) {
                return repository.append(cloneRow(entity));
            }

            const row: T = Object.assign(
                // of the class of the entity, without what it leaves out
                Object.create(Object.getPrototypeOf(entity)),
                clone({
                    ...values,
                    ...Object.fromEntries(this.primaryProperties.map((property) => [property, stored[property]])),
                }),
            );

            repository.replace(stored, row);

            return cloneRow(row);
        });
    }

    /** Runs `upsert` per entity in a transaction. The chunk size is checked, but has no effect. */
    async upsertMany(entities: T[], options: EntityRepositoryUpsertManyOptions<T> = {}): Promise<T[]> {
        resolveChunkSize(options);
        // also without an entity
        this.resolveKey(options.by);

        return this.runBatch(async (repository) => {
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
        // the rules for the id, before the ones for the patch
        this.findRowById(id, 'An update');

        const values = resolveEntityPatch<T>(patch, (property) => (
            property !== this.primaryProperty && this.isProperty(property)
        ));

        return this.runStatement((repository) => {
            const stored = repository.findRowById(id, 'An update');

            if (stored && Object.keys(values).length > 0) {
                repository.replace(stored, Object.assign(cloneRow(stored), clone(values)));
            }

            return !!stored;
        });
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
        // the rules for the id, before a transaction is waited for
        this.findRowById(id, 'A removal');

        return this.removeRow((repository) => repository.findRowById(id, 'A removal'), options.load !== false);
    }

    /** Runs `beforeRemove` for the stored row, in a transaction with the removal, when it is overridden. */
    async remove(entity: T): Promise<void> {
        if (this.isMatchable(entity)) {
            await this.removeRow((repository) => repository.findRow(entity));
        }
    }

    /**
     * Runs `save` per entity in a transaction, and waits for an open one of
     * another flow. The chunk size is checked, but has no effect.
     */
    async saveMany(entities: T[], options?: EntityRepositoryChunkOptions): Promise<T[]> {
        resolveChunkSize(options);

        return this.runBatch(async (repository) => {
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

        await this.runBatch(async (repository) => {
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
        const filters = defineEntityRemovalFilters<T>(where);
        const matches = this.compileFilters(filters);

        if (options.load === false || !this.isRemovalHooked) {
            return this.runStatement((repository) => {
                const removed = repository.selectRows(filters).filter(matches);

                repository.rows.remove(removed);

                return removed.length;
            });
        }

        return this.runBatch(async (repository) => {
            // locked at once: no other writer changes one while the hook runs for those before it
            const matching = await repository.runStatement((el) => el.selectRows(filters).filter((row) => {
                const isMatch = matches(row);

                if (isMatch) {
                    el.rows.lock(row, 'write');
                }

                return isMatch;
            }));
            let count = 0;

            for (const row of matching) {
                count += await repository.removeRow((el) => el.findRow(row)) ? 1 : 0;
            }

            return count;
        });
    }

    /**
     * Checks the `references` of the options and attaches the entities they
     * name, then runs the handler of `onValidateRelations`.
     */
    async validateRelations(data: Partial<T>): Promise<void> {
        for (const { relation, properties } of this.options.references ?? []) {
            const isUnresolved = Object.keys(properties).some((property) => isUnset(readReference(data, property)));

            if (isUnresolved) {
                continue;
            }

            const referenced = this.rows.findReferenced(relation, data);

            if (!referenced) {
                throw new EntityRelationError({
                    entity: this.options.entity,
                    relation,
                    message: `The ${relation} of the ${this.options.entity} does not exist.`,
                });
            }

            Object.assign(data, { [relation]: cloneRow(referenced) });
        }

        await this.relationsHandler?.(data);
    }

    /**
     * Set what `validateRelations` runs, after it checked the `references` of
     * the options. Without those it accepts everything by default: the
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
     * Without a `store`: restores the rows when `fn` throws. Transactions of
     * one repository run one after the other, but are not isolated from
     * writes outside of them: a rollback undoes those as well. `lock` has no
     * effect. With `join: false` a nested call undoes its own writes when it
     * throws; a joined one leaves that to the transaction it runs in. Never
     * open transactions on two repositories in opposite order from concurrent
     * flows: each waits in the queue of the other one forever.
     *
     * With a `store`: the writes are seen by others once the transaction
     * commits, and `fn` gets this repository bound to it (see
     * `withTransaction`), which is refused after the end. The repository it
     * was called on stays outside: a write through it waits for the locks of
     * the transaction, forever when the callback awaits it. Every write locks
     * its row until the end, `lock` the row a `findOneBy` or `findOneById`
     * answers. A nested call with `join: false` is a savepoint, whose locks
     * are kept until the outer end.
     *
     * @throws EntityDeadlockError with a `store`, when the transaction and
     * another one wait for each other: also when `fn` caught the error.
     */
    async transaction<R>(
        fn: (repository: this) => Promise<R>,
        options: EntityRepositoryTransactionOptions = {},
    ): Promise<R> {
        return this.rows.transaction((rows) => fn(this.bindRows(rows)), options);
    }

    /**
     * This repository bound to the transaction of another one of the same
     * store: pass the repository a callback of `transaction` gets, or `this`
     * in `beforeRemove`. It takes over the lock of that transaction.
     *
     * The bound repository is an object that inherits from this one, no
     * constructor runs: it has the fields of this one, and what it sets stays
     * its own. A function stored in a field (`find = () => this.findOneBy()`)
     * keeps this repository as its `this` and so stays outside of the
     * transaction, and a private `#field` can not be read: use methods and
     * `private` fields. A repository held in a field is not bound with it.
     *
     * @throws TypeError without a store, for a repository of another one, or
     * one that is bound to no open transaction.
     */
    withTransaction(repository: MemoryEntityRepository<any>): this {
        return this.bindRows(this.rows.join(repository.rows));
    }

    getAll(): T[] {
        return this.rows.all().map(cloneRow);
    }

    /**
     * Remove every row synchronously, without `beforeRemove`. With a `store` it
     * is refused as any other removal: `clear` of the store removes the rows
     * of every repository.
     *
     * @throws EntityRelationError when another entity still refers to a row.
     * @throws Error when an open transaction locks a row.
     */
    clear(): void {
        this.rows.executeSync((rows) => rows.remove(rows.all()));
    }

    /**
     * Store rows synchronously, completed by the `defaults`.
     *
     * With a `store` many rows are one statement: they may refer to each
     * other in any order, and are stored all or none.
     *
     * @throws EntityConflictError when the primary key or a unique key is already stored.
     * @throws EntityRelationError with a `store`, when a reference names no stored entity.
     * @throws Error with a `store`, when an open transaction locks what the row needs.
     */
    seed(entities: Partial<T>[]): T[];

    seed(entity: Partial<T>): T;

    seed(input: Partial<T> | Partial<T>[]): T | T[] {
        return this.rows.executeSync((rows) => {
            const repository = this.bindRows(rows);

            return Array.isArray(input) ?
                input.map((data) => repository.seed(data)) :
                repository.append(repository.create(input));
        });
    }

    /**
     * Runs before a row is removed (by `remove`, `removeMany`, and
     * `removeById` unless it is called with `load: false`), e.g. to remove
     * what depends on it. It gets a copy of the row as it is stored, and
     * runs in a transaction with the removal: when it throws, or the
     * transaction fails later, what it wrote through this repository is
     * undone and the row stays. Rows of another repository are not: undo
     * them yourself, or write them last. With a `store` they are, when they
     * are written through `other.withTransaction(this)`.
     *
     * It gets no second argument, unlike the hook of `@repoly/typeorm`:
     * `this` is the repository of the transaction, so write through it.
     */
    // eslint-disable-next-line @typescript-eslint/no-unused-vars -- the hook declares what an override receives
    protected async beforeRemove(_entity: T): Promise<void> {
        // nothing by default
    }

    /**
     * Remove the row `find` answers, and answer whether there was one. With an
     * override of `beforeRemove` (and `hook`) the row is read, handed to the
     * hook and removed in one transaction.
     */
    private async removeRow(find: (repository: this) => T | undefined, hook: boolean = true): Promise<boolean> {
        // no transaction without a hook: nothing happens between the read and the removal
        if (!hook || !this.isRemovalHooked) {
            return this.dropRow(find);
        }

        return this.transaction(async (repository) => {
            const stored = await repository.runStatement((el) => {
                const row = find(el);

                if (row) {
                    el.rows.lock(row, 'write');
                }

                return row;
            });

            if (!stored) {
                return false;
            }

            await repository.bindRows(repository.rows.unbatched()).beforeRemove(cloneRow(stored));

            // the hook may have replaced the row, and a removal that joined the same transaction may have taken it
            return repository.dropRow(find);
        });
    }

    private get isRemovalHooked(): boolean {
        return this.beforeRemove !== MemoryEntityRepository.prototype.beforeRemove;
    }

    /** @throws TypeError when `by` is no declared key. */
    private resolveKey(by: string[] | undefined): string[] {
        return resolveUpsertKey(by, this.primaryProperties, this.uniqueProperties);
    }

    private async dropRow(find: (repository: this) => T | undefined): Promise<boolean> {
        return this.runStatement((repository) => {
            const row = find(repository);

            if (row) {
                repository.rows.remove([row]);
            }

            return !!row;
        });
    }

    /** Run a synchronous read or write, on the repository of its transaction. See `IMemoryRows.execute`. */
    private runStatement<R>(statement: (repository: this) => R): R | Promise<R> {
        return this.rows.execute((rows) => statement(this.bindRows(rows)));
    }

    /** Run the writes for many entities in a transaction, and check their references at the end. */
    private runBatch<R>(fn: (repository: this) => Promise<R>): Promise<R> {
        return this.transaction((repository) => (
            repository.rows.batch((rows) => fn(repository.bindRows(rows)))
        ));
    }

    /** This repository on other rows: itself, or an object that inherits from it. */
    private bindRows(rows: IMemoryRows<T>): this {
        return rows === this.rows ? this : Object.create(this, { rows: { value: rows } });
    }

    private replace(stored: T, row: T): void {
        this.rows.claim(row, stored);
        this.assertIndexed(row, row);
        this.rows.replace(stored, row);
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

        // without its key there is no row to claim
        this.assertKeyed(row);
        this.rows.claim(row);
        this.assertInsertable(row);
        this.rows.insert(row);

        this.rows.complete(() => {
            Object.assign(
                entity,
                clone(Object.fromEntries(missing.filter(([, value]) => fillNull || value !== null))),
            );
        });

        return entity;
    }

    private findRow(entity: T): T | undefined {
        return this.hasPrimaryKey(entity) ? this.rows.find(this.primaryProperties, entity)[0] : undefined;
    }

    /**
     * The row of an id, undefined when none has it or can have it.
     *
     * @throws TypeError when the primary key is composite, or the id is no string.
     */
    private findRowById(id: string, action: string): T | undefined {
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
            return undefined;
        }

        return this.rows.find([primaryProperty], { [primaryProperty]: id })[0];
    }

    private assertKeyed(entity: T): void {
        const missing = this.primaryProperties.filter((property) => isUnset(entity[property]));

        // no conflict: a database refuses null in its primary key
        if (missing.length > 0) {
            throw new EntityValidationError({
                message: `The primary key of the ${this.options.entity ?? 'entity'} misses ${missing.join(', ')}.`,
                property: missing[0],
            });
        }
    }

    private assertInsertable(entity: T): void {
        if (this.findRow(entity)) {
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
        const isTaken = keys.some((properties) => (
            this.rows.find(properties, row).some((other) => !own || !this.isSameRow(other, own))
        ));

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
        const { properties, references = [] } = this.options;

        return references.every(({ relation }) => !(relation === property)) &&
            (!properties || (properties as string[]).includes(property));
    }

    private get uniqueProperties(): string[][] {
        return this.options.uniqueProperties ?? [];
    }

    private createConflictError(): EntityConflictError {
        return new EntityConflictError({ entity: this.options.entity });
    }

    /** The rows the filters can match: the ones of a key they require in full, by its index, else every one. Only for an exact comparison of text. */
    private selectRows(filters: ICondition): T[] {
        const values = pickRequiredValues(filters);
        const key = [this.primaryProperties, ...this.uniqueProperties].find((properties) => (
            properties.length > 0 &&
            properties.every((property) => Object.hasOwn(values, property)) &&
            this.rows.isExact(properties)
        ));

        return key ? this.rows.find(key, values) : this.rows.all();
    }

    /** Text is compared exactly, as a column without a case-insensitive collation is. */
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
