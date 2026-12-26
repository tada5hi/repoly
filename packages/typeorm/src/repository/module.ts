/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import { isDeepStrictEqual } from 'node:util';
import type {
    FiltersBuildInput,
    ICondition,
    IFilters,
    IQuery,
    QueryBuildInput,
} from '@rapiq/core';
import { eq } from '@rapiq/core';
import type {
    EntityRepositoryByIdOptions,
    EntityRepositoryChunkOptions,
    EntityRepositoryFindManyResult,
    EntityRepositoryLockMode,
    EntityRepositoryLookupOptions,
    EntityRepositoryMergeOptions,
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
    defineEntityFilters,
    defineEntityQuery,
    defineEntityRemovalFilters,
    dropUnmatchableIds,
    isEntityConflictError,
    isUUID,
    resolveChunkSize,
    resolveEntityPatch,
    resolveMergeData,
    resolveUpsertKey,
    splitUpsertEntities,
} from 'repoly';
import type {
    DataSource,
    DeepPartial,
    EntityManager,
    FindOneOptions,
    FindOptionsWhere,
    Repository,
    SelectQueryBuilder,
} from 'typeorm';
import { IsNull } from 'typeorm';
import {
    EntityRelationLookupError,
    isEntityUnique,
    isRowLockSupported,
    runInTransaction,
    validateEntityJoinColumns,
} from 'typeorm-extension';
import { hydrateAttributeStore } from '../attribute/read/module';
import { saveWithAttributeStore } from '../attribute/save/module';
import { carryAttributeStoreKeys, getAttributeParentMetadata } from '../attribute/store/helpers';
import { applyFilters } from '../filters';
import type { ApplyQueryOutput } from '../query';
import {
    applyQuery,
    boundQueryPagination,
    fetchMany,
    fetchOne,
} from '../query';
import { isMySQLFamily, isPostgresFamily } from '../transaction/helpers';
import { isDeadlockError, translateDatabaseError } from './errors';
import {
    bindDataSource,
    bindRepository,
    boundChunkSize,
    copyEntity,
    countConstructorParameters,
    dropOutdatedRelations,
    hasPrimaryKey,
    insertEntity,
    rememberPrimaryKey,
    rememberProperties,
    resolveLockMode,
    runQueued,
    saveEntities,
    saveEntity,
    translateWhereConditions,
    writeStoredEntity,
} from './helpers';
import type { TypeormEntityRepositoryOptions } from './types';
import {
    buildKeyCondition,
    getKeyColumns,
    getUniqueProperties,
    isInsertable,
    pickReplacedValues,
    readStoredKey,
    replaceStoredEntity,
    upsertEntities,
} from './upsert';

/**
 * The typeorm implementation of the repository contract, configured per
 * entity. A subclass passes its options and adds what only its entity needs.
 *
 * Reads that answer a caller (`findMany`, `findOneById`, `findOneByName`,
 * `findOneWithQuery`) run `extendMany` or `extendOne`. `findOneBy` and
 * `findManyBy` never do: a write loads through them and must not carry the
 * extension into the save.
 *
 * With `options.attributes` the entity has an attribute store: a read by id
 * or name loads all of it, `create` and `merge` carry its keys, and `save`
 * and `insert` write them with the row. To write with `replace`, call
 * `saveWithAttributeStore` through `persist` in the subclass.
 */
export abstract class TypeormEntityRepository<
    T extends ObjectLiteral,
    R extends Repository<T> = Repository<T>,
> implements IEntityRepository<T> {
    protected readonly repository: R;

    protected options: TypeormEntityRepositoryOptions;

    private primaryPropertyPaths: string[] | undefined;

    protected constructor(repository: R, options: TypeormEntityRepositoryOptions) {
        this.repository = repository;
        this.options = options;
    }

    /**
     * The `maxLimit` of the schema (`options.query.schema`) holds for every
     * query, built in code or decoded: one without a limit is paged at it.
     *
     * @throws EntityValidationError when the limit of the query is above it,
     * or no positive integer.
     * @throws TypeError when the schema is given by a name the registry of the
     * options does not hold.
     */
    async findMany(query?: QueryBuildInput<T> | IQuery): Promise<EntityRepositoryFindManyResult<T>> {
        const { alias } = this.options;
        // before anything is read
        const bounded = boundQueryPagination(defineEntityQuery<T>(query), this.options.query);
        const qb = this.repository.createQueryBuilder(alias);

        for (const property of this.primaryProperties) {
            qb.addGroupBy(`${alias}.${property}`);
        }

        this.restrictQuery(qb);

        const { pagination, complete } = this.applyQuery(qb, bounded);
        const { joinAttributes, havings } = qb.expressionMap;

        // one row per key already, and postgres reads the whole table to group it.
        // Not before: `applyQuery` refuses a grouped query by the grouping
        if (joinAttributes.length === 0 && havings.length === 0) {
            qb.groupBy();
        }

        const { data, total } = await fetchMany(qb, complete);

        await this.extendMany(data);

        return { data, meta: { ...pagination, total } };
    }

    async findOneById(id: string): Promise<T | null> {
        const { primaryProperty } = this;

        if (!primaryProperty) {
            throw new TypeError(
                `A lookup by id requires a single primary property, the ${this.options.entity} has ${this.primaryProperties.length}.`,
            );
        }

        return this.complete(await this.findOneBy(eq(primaryProperty, id)));
    }

    async findOneByName(name: string, options?: EntityRepositoryLookupOptions): Promise<T | null> {
        const qb = this.createNameQueryBuilder(name, await this.resolveLookupOptions(options));

        if (!qb) {
            return null;
        }

        this.restrictQuery(qb);

        return this.complete(await qb.getOne());
    }

    async findOneByIdOrName(idOrName: string, options?: EntityRepositoryLookupOptions): Promise<T | null> {
        // a name may be shaped like an id
        const entity = this.primaryProperty ? await this.findOneById(idOrName) : null;

        return entity ?? this.findOneByName(idOrName, options);
    }

    async findManyBy(where: FiltersBuildInput<T> | ICondition): Promise<T[]> {
        const qb = this.createFiltersQueryBuilder(where);

        return qb ? qb.getMany() : [];
    }

    async findOneBy(where: FiltersBuildInput<T> | ICondition): Promise<T | null> {
        // a driver without row locks refuses the lock, so one class serves both
        const mode = isRowLockSupported(this.dataSource) ?
            resolveLockMode(this.options.lock ?? 'none', this.dataSource.options.type) :
            undefined;
        const qb = this.createFiltersQueryBuilder(where, {
            take: 1,
            // postgres refuses to lock a join: load eager relations apart
            ...(mode ? { lock: { mode }, relationLoadStrategy: 'query' } : {}),
        });

        try {
            return qb ? await qb.getOne() : null;
        } catch (e) {
            // the lock may be what a deadlock is resolved by
            throw isDeadlockError(e) ? this.translateError(e) : e;
        }
    }

    create(data: Partial<T>): T {
        return this.carryKeys(this.repository.create(data as DeepPartial<T>), data);
    }

    merge(entity: T, data: Partial<T>, options?: EntityRepositoryMergeOptions): T {
        const { metadata } = this.repository;
        // the property at the top holds an embedded key: a column of its own may have the name of the inner one
        const values = resolveMergeData(data, options, metadata.primaryColumns.map((column) => column.propertyPath.split('.')[0]!));
        const output = this.repository.merge(entity, values as DeepPartial<T>);

        dropOutdatedRelations(metadata, output, values);

        return this.carryKeys(output, values);
    }

    async save(entity: T): Promise<T> {
        return this.persist(() => this.saveRow(entity));
    }

    async insert(entity: T): Promise<T> {
        // the write completes the copy: the argument stays as it was
        const copy = copyEntity(this.repository.metadata, entity);

        return this.persist(() => this.insertRow(copy));
    }

    /** `upsertMany` of one entity. */
    async upsert(entity: T, options: EntityRepositoryUpsertOptions<T> = {}): Promise<T> {
        const [row] = await this.upsertMany([entity], { by: options.by });

        return row!;
    }

    /**
     * On the postgres family one `INSERT ... ON CONFLICT ... DO UPDATE ...
     * RETURNING` per chunk, in a transaction for several entities. A
     * subscriber of typeorm gets an insert event for each entity, also for a
     * replaced one, as from `Repository.upsert`. An entity whose key an earlier one
     * of the chunk has starts another statement.
     *
     * Otherwise the row is read by its key and written by `saveRow`, or
     * inserted by `insertRow` when there is none, one entity after another
     * in a transaction on the instance of `withManager`: on a database
     * without such a statement (mysql matches any unique key with its own,
     * and would replace another row), with an attribute store, a version
     * column, or an override of one of the two. A concurrent insert of the same key is
     * replaced as well. In a transaction of the caller on mysql, two that
     * both insert a key can deadlock on it.
     *
     * A key is a unique constraint or a unique index of the metadata, partial
     * ones left out. A replaced row keeps its create date and every
     * column declared with `update: false`; a delete date the entity does not carry is
     * cleared, so a soft-deleted row is back. The attribute store writes as by `save`: an attribute
     * the entity leaves out stays.
     */
    async upsertMany(entities: T[], options: EntityRepositoryUpsertManyOptions<T> = {}): Promise<T[]> {
        const { metadata } = this.repository;
        const key = resolveUpsertKey(options.by, this.primaryProperties, getUniqueProperties(metadata));
        const chunkSize = boundChunkSize(metadata, resolveChunkSize(options));

        if (entities.length === 0) {
            return [];
        }

        const isPlain = this.isUpsertPlain && entities.every((entity) => isInsertable(metadata, entity));

        if (isPlain) {
            const columns = getKeyColumns(metadata, key);
            const chunks = splitUpsertEntities(entities, chunkSize, (entity) => readStoredKey(this.dataSource, columns, entity));

            // of several rows a statement may leave one out (a trigger), which is an error after it
            if (entities.length === 1) {
                return this.persist(() => upsertEntities(this.repository, entities, key));
            }

            return this.persist(() => this.openTransaction(async (manager) => {
                const repository = bindRepository(manager, this.repository);
                const output: T[] = [];

                for (const chunk of chunks) {
                    output.push(...await upsertEntities(repository, chunk, key));
                }

                return output;
            }));
        }

        const write = (isInsertGuarded: boolean) => this.persist(() => this.runBound(async (instance) => {
            const output: T[] = [];

            for (const entity of entities) {
                output.push(await instance.upsertRow(entity, key, isInsertGuarded));
            }

            return output;
        }));

        // a transaction of its own is rolled back and run again when a concurrent insert took the
        // key: the failed insert holds a shared lock on mysql, on which parallel ones deadlock
        if (isRowLockSupported(this.dataSource) && !this.repository.manager.queryRunner?.isTransactionActive) {
            try {
                return await write(false);
            } catch (e) {
                if (!isEntityConflictError(e)) {
                    throw e;
                }
            }
        }

        return write(true);
    }

    /**
     * By default the row is read by its id and written as `save` writes it,
     * in one transaction (the open one is joined) on the instance of
     * `withManager`: the read takes a write lock where the driver has row
     * locks, the patch is set on the entity it answers, and `saveRow` stores
     * it through `persist`. So an override of `saveRow` and the attribute
     * store run, and a subscriber of typeorm gets the entity and the stored
     * one. `Repository.save` writes what changed: a patch that changes no
     * value runs no UPDATE, and sets no update date and no version. It never
     * inserts: the lock keeps the row, and an insert of the entity that was
     * read is refused before its statement (`writeStoredEntity`). The
     * statement of `load: false` then writes the patch and answers whether
     * the row is there: `false` for one that is gone by then, `true` for one
     * `Repository.save` did not find because its plain read answers from a
     * snapshot (mysql, a row another transaction stored after the first
     * plain read of this one). For that row `saveRow` stored nothing, and a
     * subscriber of typeorm gets the event without an entity.
     *
     * With `load: false` it is one UPDATE through `persist`, on the manager
     * of the repository, without a read. It sets an update date and counts a
     * version column up, as every update of typeorm does. `saveRow` is not
     * called, and a subscriber of typeorm gets the event without an entity.
     * On mysql a driver configured to count changed rows (without its
     * `FOUND_ROWS` flag) reports none for a row that holds the values
     * already, and typeorm hands on nothing else of its answer. So when no
     * row is reported there, a second statement reads whether the row exists,
     * in a transaction with a share lock: a plain read answers from the snapshot.
     *
     * Both check the id and the patch before any statement. The patch takes
     * the columns of the entity itself. A relation, a column of an embedded
     * object, a key of the attribute store, a column declared with
     * `update: false`, and a column typeorm writes itself (create, update and
     * delete date, version) throw a `TypeError`.
     *
     * A soft-deleted row (one with a delete date) is not matched, as it is
     * not found by a read: it is left as it is, and the answer is `false`.
     *
     * @throws TypeError as the contract, and by default for a class
     * `withManager` can not build.
     */
    async updateById(id: string, patch: Partial<T>, options: EntityRepositoryByIdOptions = {}): Promise<boolean> {
        const idCondition = this.buildIdCondition(id, 'An update');
        const values = resolveEntityPatch<T>(patch, (property) => this.isUpdatableProperty(property));

        if (!idCondition) {
            return false;
        }

        const { deleteDateColumn } = this.repository.metadata;
        // an UPDATE of typeorm matches a soft-deleted row, a read does not
        const where = deleteDateColumn ?
            ({ ...idCondition, [deleteDateColumn.propertyName]: IsNull() } as FindOptionsWhere<T>) :
            idCondition;

        if (Object.keys(values).length === 0) {
            return this.existsCurrently(where);
        }

        if (options.load !== false) {
            return this.persist(() => this.runBound(async (instance) => {
                const entity = await instance.findOneForWrite(idCondition, 'write-non-key');

                if (!entity) {
                    return false;
                }

                Object.assign(entity, values);

                const isStored = await writeStoredEntity(instance.dataSource, entity, () => instance.saveRow(entity));

                // refused: the row is gone, or the read of `Repository.save` missed it in its snapshot
                return isStored || instance.updateRow(where, values);
            }));
        }

        return this.persist(() => this.updateRow(where, values));
    }

    /**
     * By default the row is read by its id and removed as `remove` removes
     * it, in one transaction (the open one is joined) on the instance of
     * `withManager`: the read takes a write lock where the driver has row
     * locks, `beforeRemove` runs for the entity it answers, and typeorm
     * removes that entity, so its subscribers get the entity and the stored
     * one. An id without a row answers `false` after the read. Of several
     * callers one gets `true` and runs the hook: the others wait for the
     * lock and find no row. On better-sqlite3 they wait in the process
     * (`runQueued`), which holds for the callers of this method on one data
     * source: a `remove` or a `load: false` that deletes the row between the
     * read and the removal is not noticed, and both report the removal.
     *
     * With `load: false` it is one DELETE through `persist`, on the manager
     * of the repository, without a read: `beforeRemove` does not run, and a
     * subscriber of typeorm gets the event without an entity.
     *
     * What depends on the row is left to the database, as by `remove`: the
     * rows of an attribute store go with their parent through the foreign
     * key of the row entity (`onDelete: 'CASCADE'`), nothing here deletes
     * them, and a row that is still referred to without such a rule is
     * refused with an `EntityRelationError`.
     *
     * A soft-deleted row (one with a delete date) is deleted like any other
     * and answers `true`, with and without the read: the statement is a
     * DELETE, as the one of `remove`, and no delete date is set by either.
     * The hook and the subscribers get such a row too.
     *
     * @throws TypeError as the contract, and by default for a class
     * `withManager` can not build.
     */
    async removeById(id: string, options: EntityRepositoryByIdOptions = {}): Promise<boolean> {
        const where = this.buildIdCondition(id, 'A removal');

        if (!where) {
            return false;
        }

        if (options.load === false) {
            const { affected } = await this.persist(() => this.repository.delete(where));

            return !!affected;
        }

        const remove = () => this.persist(() => this.runBound(async (instance) => {
            const entity = await instance.findOneForWrite(where, 'write', { withDeleted: true, loadEagerRelations: true });

            if (!entity) {
                return false;
            }

            // typeorm clears it, and the hook or a subscriber may keep the entity
            const restore = rememberPrimaryKey(instance.repository.metadata, entity);

            try {
                await instance.beforeRemove(entity, instance.repository.manager);
                await instance.repository.remove(entity);
            } finally {
                restore();
            }

            return true;
        }));

        return isRowLockSupported(this.dataSource) ?
            remove() :
            runQueued(this.dataSource, `${this.repository.metadata.name}:${id}`, remove);
    }

    async remove(entity: T): Promise<void> {
        await this.removeRows([entity], 1);
    }

    /**
     * With an attribute store or an override of `saveRow` the rows are written
     * one after another by `saveRow`, on the instance of `withManager`, and the
     * chunk size has no effect. An override of `save` is not run: override this
     * as well.
     *
     * On better-sqlite3 all or nothing holds for one write at a time: see `openTransaction`.
     */
    async saveMany(entities: T[], options?: EntityRepositoryChunkOptions): Promise<T[]> {
        const chunkSize = resolveChunkSize(options);

        if (entities.length === 0) {
            return [];
        }

        // a bulk write would skip them
        const isPlain = !this.options.attributes && this.saveRow === TypeormEntityRepository.prototype.saveRow;
        const restore = rememberProperties(entities);

        try {
            if (isPlain) {
                return await this.persist(() => saveEntities(this.repository, entities, chunkSize));
            }

            return await this.persist(() => this.runBound(async (instance) => {
                const output: T[] = [];

                for (const entity of entities) {
                    output.push(await instance.saveRow(entity));
                }

                return output;
            }));
        } catch (e) {
            restore();

            throw e;
        }
    }

    /**
     * Runs `beforeRemove` for every entity, then removes the rows. An
     * override of `remove` is not run: override this as well.
     */
    async removeMany(entities: T[], options?: EntityRepositoryChunkOptions): Promise<void> {
        await this.removeRows(entities, resolveChunkSize(options));
    }

    /**
     * One DELETE. A soft-deleted row is not matched, as it is not found by
     * `findManyBy`, and a condition on a relation throws a `TypeError`: a
     * DELETE has no join. A subscriber of typeorm gets the event without an entity.
     *
     * With an override of `beforeRemove` the matching rows are read with a
     * write lock where the driver has row locks, handed to the hook and
     * removed as by `removeMany`, in one transaction on the instance of
     * `withManager`. `load: false` keeps the one DELETE without the hook.
     */
    async removeManyBy(
        where: FiltersBuildInput<T> | ICondition,
        options: EntityRepositoryRemoveManyByOptions = {},
    ): Promise<number> {
        const filters = dropUnmatchableIds(defineEntityRemovalFilters<T>(where), this.primaryProperty, this.isId);

        if (!filters) {
            return 0;
        }

        const isHooked = this.beforeRemove !== TypeormEntityRepository.prototype.beforeRemove;

        if (options.load === false || !isHooked) {
            const { affected } = await this.persist(() => this.createRemovalQueryBuilder(filters).delete().execute());

            return affected ?? 0;
        }

        return this.persist(() => this.runBound(async (instance) => {
            const qb = instance.createRemovalQueryBuilder(filters);

            if (isRowLockSupported(instance.dataSource)) {
                qb.setLock('pessimistic_write');
            }

            // the hook gets the row as from `removeById`. Postgres refuses to lock a join: load eager relations apart
            const rows = await qb.setFindOptions({ loadEagerRelations: true, relationLoadStrategy: 'query' }).getMany();

            await instance.removeStoredRows(rows, resolveChunkSize());

            return rows.length;
        }));
    }

    /**
     * Reads on the connection of the repository. In a transaction on postgres a
     * malformed reference id fails the statement, which aborts the
     * transaction: validate the shape of an id before.
     */
    async validateRelations(data: Partial<T>): Promise<void> {
        try {
            await validateEntityJoinColumns(data, {
                dataSource: bindDataSource(this.repository.manager),
                entityTarget: this.options.target,
            });
        } catch (e) {
            if (!(e instanceof EntityRelationLookupError)) {
                throw e;
            }

            throw new EntityRelationError({
                message: `The ${e.relation} of the ${this.options.entity} does not exist.`,
                relation: e.relation,
                cause: e,
            });
        }
    }

    /**
     * Reads on the connection of the repository, and never waits for a row lock.
     * On mysql (REPEATABLE READ) a transaction reads from its snapshot: a key
     * another one committed since is reported by the write alone.
     */
    async checkUniqueness(data: Partial<T>, existing?: T): Promise<void> {
        const isUnique = await isEntityUnique({
            dataSource: bindDataSource(this.repository.manager),
            entityTarget: this.options.target,
            entity: data,
            entityExisting: existing,
        });

        if (!isUnique) {
            throw this.createConflictError();
        }
    }

    /**
     * `lock` is taken by `findOneBy` and `findOneById` alone. A nested call
     * that names none takes the one of the transaction it runs in. Every other
     * read is a query (`findOneByName`, `findManyBy`, `findMany`,
     * `findOneWithQuery`) and never locks: postgres refuses to lock a joined
     * or grouped one. Make the locking read the first of the transaction: on
     * mysql (REPEATABLE READ) a plain read before it fixes the snapshot later
     * plain reads answer from.
     *
     * On postgres a failed statement aborts the transaction, a conflict of
     * `save` or `insert` included, and on mysql a deadlock ends it. When the
     * callback catches the error and returns, nothing is stored and
     * `transaction` rejects with a `DriverError` of typeorm-extension, with
     * the error of that statement as `cause`. To go on after a failure, run
     * what may fail in a nested transaction with `join: false`, a savepoint. Nested ones of one
     * transaction must not run in parallel: their savepoints would overlap.
     * A transaction opened with typeorm itself and joined here has no such
     * check.
     *
     * Every write has to settle before the callback ends, also when another
     * one fails: await them one by one, or parallel ones with
     * `Promise.allSettled`, and throw after it. `Promise.all` rejects at the
     * first failure, and a `save` still running then can store its row after
     * the rollback (seen on mysql).
     *
     * A driver without row locks (better-sqlite3) shares one connection, and a
     * transaction covers everything that runs on it. There `fn` joins the one
     * that is open on the connection, whoever opened it, and opens one
     * otherwise; `join: false` nests a savepoint in the open one. No read
     * locks. Transactions that run in parallel are not kept apart: unless the
     * caller serializes them, they share one commit and one rollback (the
     * ones of the transaction that was opened first), and what a callback
     * writes after that commit is stored by itself.
     */
    async transaction<O>(
        fn: (repository: this) => Promise<O>,
        options: EntityRepositoryTransactionOptions = {},
    ): Promise<O> {
        const { lock = this.options.lock ?? 'none', join } = options;

        return this.openTransaction((manager) => fn(this.withManager(manager, lock)), join);
    }

    /**
     * This repository on another manager, whose single-row reads take the
     * lock: the instance a transaction hands its callback. Call it to bind
     * the repository to a transaction opened elsewhere (`manager` of
     * `dataSource.transaction`), next to the other repositories that write
     * in it. `lock` is the one of the options by default.
     *
     * The default calls the constructor with the typeorm repository alone and
     * hands the instance the options of this one.
     * Override it in a class whose constructor takes anything else, set `lock`
     * in the options of the instance, and build every repository it depends on
     * from `manager` as well: one left on the old manager reads and writes
     * outside of the transaction. A constructor that declares more parameters
     * is refused, an optional one (`?`) included. One with a default value and
     * a rest parameter go unnoticed: the instance gets the default.
     *
     * @throws TypeError for a class the default can not build.
     */
    withManager(manager: EntityManager, lock: EntityRepositoryLockMode = this.options.lock ?? 'none'): this {
        const Constructor = this.constructor as new (repository: R) => this;
        const isBuildable = countConstructorParameters(Constructor) === 1;
        let repository: R | undefined;
        let instance: this | undefined;
        let cause: unknown;

        if (isBuildable) {
            try {
                repository = bindRepository(manager, this.repository);
            } catch (e) {
                throw new TypeError(`${Constructor.name} has to override withManager: ${(e as Error).message}`, { cause: e });
            }

            try {
                instance = new Constructor(repository);
            } catch (e) {
                cause = e;
            }
        }

        if (instance?.repository?.manager !== manager) {
            throw new TypeError(
                `${Constructor.name} has to override withManager: its constructor does not take the typeorm repository alone.`,
                cause ? { cause } : undefined,
            );
        }

        instance.options = { ...this.options, lock };

        return instance;
    }

    /**
     * A single read by id or name that also applies a decoded query (fields,
     * relations, filters) to the row. Without a single primary property it is
     * a read by name.
     */
    protected async findOneWithQuery(
        idOrName: string,
        query?: IQuery,
        options?: EntityRepositoryLookupOptions,
    ): Promise<T | null> {
        const { alias } = this.options;
        const { primaryProperty } = this;

        if (primaryProperty && this.isId(idOrName)) {
            const qb = this.repository.createQueryBuilder(alias).where({ [primaryProperty]: idOrName });
            const entity = await this.fetchOneWithQuery(qb, query);

            // only an id no row has falls back to the name: the query may
            // have filtered the row away
            if (entity || await this.findOneBy(eq(primaryProperty, idOrName))) {
                return entity;
            }
        }

        const qb = this.createNameQueryBuilder(idOrName, await this.resolveLookupOptions(options));

        return qb ? this.fetchOneWithQuery(qb, query) : null;
    }

    /**
     * Resolve the options of a lookup by name before its query is built, e.g.
     * a key of the consumer into a `scope`. Called once per lookup by
     * `findOneByName`, `findOneByIdOrName` and `findOneWithQuery`, unless the
     * id answered it. A scope value that is not found has to stay `undefined`:
     * the lookup then matches nothing.
     */
    protected async resolveLookupOptions(
        options?: EntityRepositoryLookupOptions,
    ): Promise<EntityRepositoryLookupOptions | undefined> {
        return options;
    }

    /**
     * Undefined when the lookup matches nothing: the entity has no name, or a
     * scope value is `undefined` (its owner could not be resolved). The caller
     * runs `resolveLookupOptions` before and `restrictQuery` on the builder
     * after it (`fetchOneWithQuery` does the latter).
     */
    protected createNameQueryBuilder(
        name: string,
        options: EntityRepositoryLookupOptions = {},
    ): SelectQueryBuilder<T> | undefined {
        const {
            alias,
            nameProperty = this.repository.metadata.findColumnWithPropertyPath('name') ? 'name' : false,
            scopeProperties = [],
        } = this.options;
        const { scope = {} } = options;

        if (nameProperty === false) {
            return undefined;
        }

        const unknown = Object.keys(scope).find((property) => !scopeProperties.includes(property));

        if (typeof unknown !== 'undefined') {
            throw new TypeError(`The property ${unknown} is no scope property of the ${this.options.entity}.`);
        }

        const isUnresolved = Object.values(scope).some((value) => typeof value === 'undefined');

        if (isUnresolved) {
            return undefined;
        }

        return this.repository
            .createQueryBuilder(alias)
            .where(translateWhereConditions({ ...scope, [nameProperty]: name }));
    }

    /**
     * The query builder of `findOneBy` and `findManyBy`, for a read of your
     * own by the same conditions. Undefined when they can match nothing: they
     * require an id no row can have. It loads eager relations, and does not
     * run `restrictQuery`. With a `lock` in the find options a condition on a
     * relation throws a `TypeError`: a locking read must not join.
     */
    protected createFiltersQueryBuilder(
        where: FiltersBuildInput<T> | ICondition,
        options: Omit<FindOneOptions<T>, 'where'> & { take?: number } = {},
    ): SelectQueryBuilder<T> | undefined {
        const filters = dropUnmatchableIds(defineEntityFilters<T>(where), this.primaryProperty, this.isId);

        if (!filters) {
            return undefined;
        }

        const qb = this.repository.createQueryBuilder(this.options.alias).setFindOptions(options);

        applyFilters(qb, filters, { singleTable: !!options.lock });

        return qb;
    }

    /**
     * Run a write. A unique index refusing the row is answered with a
     * conflict: the losing side of a race `checkUniqueness` can not close.
     * A foreign key refusing it (a reference to nothing, a removal of a row
     * that is still referred to) is answered with an `EntityRelationError`,
     * a column refusing its value (null, too long, malformed, a check) with an
     * `EntityValidationError`, and a deadlock with an `EntityDeadlockError`.
     * Every write a subclass adds has to go through here.
     */
    protected async persist<O>(write: () => Promise<O>): Promise<O> {
        try {
            return await write();
        } catch (e) {
            throw this.translateError(e);
        }
    }

    /** The write of `save`, run by `persist`. */
    protected async saveRow(entity: T): Promise<T> {
        return this.writeRow(entity, (repository) => saveEntity(repository, entity));
    }

    /** The write of `insert`, run by `persist` on a copy of the argument, which it completes and answers. */
    protected async insertRow(entity: T): Promise<T> {
        return this.writeRow(entity, (repository) => insertEntity(repository, entity), true);
    }

    /**
     * `create` and `merge` of typeorm copy columns only: the keys of `data`
     * that are stored elsewhere are carried here, so that a write finds them.
     * The default carries the keys of the attribute store.
     */
    protected carryKeys(entity: T, data: Partial<T>): T {
        const { attributes } = this.options;

        return attributes ?
            carryAttributeStoreKeys(this.repository.manager, attributes, entity, data) :
            entity;
    }

    /**
     * Load the keys that are stored elsewhere onto a row read by id or name,
     * before it is extended: by default the properties and the custom
     * attributes of the attribute store. A query read gets the ones it
     * requests from the key resolvers of `options.query`.
     */
    protected async hydrateKeys(entity: T): Promise<void> {
        const { attributes } = this.options;

        if (attributes) {
            await hydrateAttributeStore(this.repository.manager, attributes, [entity], { custom: true });
        }
    }

    /* eslint-disable @typescript-eslint/no-unused-vars -- the hooks declare what an override receives */

    /**
     * Runs before a row is removed (by `remove`, `removeMany`, and
     * `removeById` unless it is called with `load: false`), e.g. to remove
     * the rows that depend on it, in the transaction of the removal: when the row is refused, what the hook
     * wrote is undone. It runs on the instance of `withManager`, as a callback
     * of `transaction` does, so write through `this.repository` or `manager`,
     * which is the one of it, and keep no state on the instance.
     */
    protected async beforeRemove(_entity: T, _manager: EntityManager): Promise<void> {
        // nothing by default
    }

    /**
     * Narrow the reads that answer a caller by a query or a name to the rows
     * the repository serves: `findMany`, `findOneWithQuery` and a lookup by name. It does not
     * narrow `findOneById`, `findOneBy` and `findManyBy`, which take their
     * condition from the caller, so it is no tenancy guard by itself.
     *
     * The builder of `findMany` is grouped by the primary key (dropped again
     * when neither a join nor a HAVING was added), but typeorm counts
     * without the grouping: a HAVING gives a wrong `total` on a full page, a
     * WHERE does not. The single-row reads (`findOneWithQuery` and a lookup by
     * name) are not grouped at all: a HAVING breaks them.
     */
    protected restrictQuery(_qb: SelectQueryBuilder<T>): void {
        // every row by default
    }

    protected async extendOne(_entity: T): Promise<void> {
        // nothing by default
    }

    protected async extendMany(_entities: T[]): Promise<void> {
        // nothing by default
    }

    /* eslint-enable @typescript-eslint/no-unused-vars */

    protected get dataSource(): DataSource {
        return this.repository.manager.dataSource;
    }

    /** The paths of the primary properties, from the metadata of the entity. */
    protected get primaryProperties(): readonly string[] {
        // not in the constructor: the data source may not be initialized there
        this.primaryPropertyPaths ??= this.repository.metadata.primaryColumns.map((column) => column.propertyPath);

        return this.primaryPropertyPaths;
    }

    /**
     * The only primary property, undefined when the entity has a composite key or
     * none.
     */
    protected get primaryProperty(): string | undefined {
        return this.primaryProperties.length === 1 ? this.primaryProperties[0] : undefined;
    }

    /**
     * Whether a property is a column of the entity itself: no relation (the
     * join column typeorm adds for one without a column of its own is
     * virtual), no computed one (`@VirtualColumn`), no key of the attribute
     * store. Only such a name may reach a statement as an identifier.
     */
    protected isStoredProperty(property: string): boolean {
        const { metadata } = this.repository;

        return !metadata.findRelationWithPropertyPath(property) &&
            metadata.columns.some((column) => (
                column.propertyPath === property && !column.isVirtual && !column.isVirtualProperty
            ));
    }

    /**
     * Whether `updateById` may set a property: a column of the entity itself
     * that is neither primary, nor declared with `update: false`, nor written
     * by typeorm (create, update and delete date, version).
     */
    protected isUpdatableProperty(property: string): boolean {
        const column = this.repository.metadata.findColumnWithPropertyPath(property);

        if (!column || !column.isUpdate || column.isPrimary) {
            return false;
        }

        const isManaged = column.isCreateDate || column.isUpdateDate || column.isDeleteDate || column.isVersion;

        return !isManaged && this.isStoredProperty(property);
    }

    /**
     * The condition of `updateById` and `removeById`, for their read and for
     * their single statement, undefined when no row can have the id. A
     * repository that serves a part of the rows narrows it in an override.
     *
     * @throws TypeError when the entity has no single primary property, or the id is no string.
     */
    protected buildIdCondition(id: string, action: string): FindOptionsWhere<T> | undefined {
        const { primaryProperty } = this;

        if (!primaryProperty) {
            throw new TypeError(
                `${action} by id requires a single primary property, the ${this.options.entity} has ${this.primaryProperties.length}.`,
            );
        }

        // any other value would reach the statement: mysql compares the number 0 with text as equal
        if (typeof id !== 'string') {
            throw new TypeError(`The ${primaryProperty} is no string.`);
        }

        if (!this.isId(id)) {
            return undefined;
        }

        // typeorm reads the value of an embedded column (`key.code`) from the nested object
        return primaryProperty
            .split('.')
            .reduceRight<unknown>((value, key) => ({ [key]: value }), id) as FindOptionsWhere<T>;
    }

    /** Whether a value can be one of the single primary property, by `options.isId`. */
    protected get isId(): (value: string) => boolean {
        return this.options.isId ?? isUUID;
    }

    /** Load the keys of a row read by id or name that are stored elsewhere, and extend it. */
    protected async complete(entity: T | null): Promise<T | null> {
        if (entity) {
            await this.hydrateKeys(entity);
            await this.extendOne(entity);
        }

        return entity;
    }

    /**
     * Apply a decoded query with the schema, the key resolvers and the
     * required properties of the options. Fetch the rows with `fetchMany` or
     * `fetchOne` and hand them `complete`: any other fetch ships what a field
     * condition denies.
     */
    protected applyQuery(qb: SelectQueryBuilder<T>, query?: IQuery): ApplyQueryOutput {
        const {
            attributes,
            query: options,
            requiredProperties,
        } = this.options;

        if (attributes) {
            // refuses a parent the store can not serve, also when no key of it is queried
            getAttributeParentMetadata(this.repository.manager, attributes);
        }

        return applyQuery(qb, query, { ...options, requiredProperties });
    }

    /** Narrow a builder by `restrictQuery`, apply a decoded query to it, and answer its row extended. */
    protected async fetchOneWithQuery(qb: SelectQueryBuilder<T>, query?: IQuery): Promise<T | null> {
        this.restrictQuery(qb);

        const { complete } = this.applyQuery(qb, query);
        const entity = await fetchOne(qb, complete);

        if (entity) {
            await this.extendOne(entity);
        }

        return entity;
    }

    /**
     * The single statement of `updateById`: whether a row matches, which gets
     * the values. On the mysql family `affected` may count the rows changed,
     * so a report of none is followed by a read.
     */
    private async updateRow(where: FindOptionsWhere<T>, values: Parameters<R['update']>[1]): Promise<boolean> {
        const { affected } = await this.repository.update(where, values);

        if (affected) {
            return true;
        }

        return isMySQLFamily(this.dataSource.options.type) && this.existsCurrently(where);
    }

    /**
     * Whether a row matches now, as a write would see it. In a transaction on
     * mysql (REPEATABLE READ) a plain read answers from the snapshot, which
     * may hold a row another transaction removed since: a locking read does not.
     */
    private async existsCurrently(where: FindOptionsWhere<T>): Promise<boolean> {
        const { manager } = this.repository;

        // typeorm refuses a locking read outside of a transaction, where a plain one is
        // current, and on a driver without row locks, which has no snapshot either
        if (!manager.queryRunner?.isTransactionActive || !isRowLockSupported(this.dataSource)) {
            return this.repository.existsBy(where);
        }

        const rows = await this.repository
            .createQueryBuilder(this.options.alias)
            .select('1')
            .where(where)
            .setLock('pessimistic_read')
            .getRawMany();

        return rows.length > 0;
    }

    /**
     * The row of a write by id or by a key, read with the lock where the
     * driver has row locks, in the transaction of the write. Not through
     * `findOneBy`: a removal matches a soft-deleted row, as its DELETE does.
     * An update loads no eager relation: its object would win over a
     * reference value it writes.
     */
    private async findOneForWrite(
        where: FindOptionsWhere<T>,
        lock: EntityRepositoryLockMode,
        options: { withDeleted?: boolean, loadEagerRelations?: boolean } = {},
    ): Promise<T | null> {
        const { withDeleted = false, loadEagerRelations = false } = options;
        const mode = isRowLockSupported(this.dataSource) ?
            resolveLockMode(lock, this.dataSource.options.type) :
            undefined;

        return this.repository
            .createQueryBuilder(this.options.alias)
            .setFindOptions({
                where,
                take: 1,
                withDeleted,
                loadEagerRelations,
                // postgres refuses to lock a join: load eager relations apart
                ...(mode ? { lock: { mode }, relationLoadStrategy: 'query' } : {}),
            })
            .getOne();
    }

    /**
     * The rows of a `removeManyBy`, for its DELETE and for its read. The
     * conditions name the table, not the alias of the options: a DELETE has none.
     */
    private createRemovalQueryBuilder(filters: IFilters): SelectQueryBuilder<T> {
        const { deleteDateColumn, tableName } = this.repository.metadata;
        const qb = this.repository.createQueryBuilder(tableName);

        applyFilters(qb, filters, { singleTable: true });

        // a read adds it by itself, a DELETE does not
        if (deleteDateColumn) {
            qb.andWhere(`${qb.escape(tableName)}.${qb.escape(deleteDateColumn.databaseName)} IS NULL`);
        }

        return qb;
    }

    /** Whether an upsert may be the statement of the postgres family, which runs nothing else a write runs. */
    private get isUpsertPlain(): boolean {
        const { prototype } = TypeormEntityRepository;

        return isPostgresFamily(this.dataSource.options.type) &&
            !this.options.attributes &&
            // the statement can not count it up
            !this.repository.metadata.versionColumn &&
            // `excluded` does not hold what an insert leaves out
            this.repository.metadata.columns.every((column) => column.isInsert || !column.isUpdate) &&
            // it would match the row of another type of a single table inheritance
            !this.repository.metadata.discriminatorColumn &&
            this.saveRow === prototype.saveRow &&
            this.insertRow === prototype.insertRow;
    }

    /**
     * The upsert of one entity by a read and a write, in the transaction of
     * the instance. With `isInsertGuarded` an insert that is refused since
     * another writer took the key meanwhile is followed by the replacement of
     * that row, else its conflict is thrown.
     */
    private async upsertRow(input: T, key: string[], isInsertGuarded: boolean): Promise<T> {
        const { metadata } = this.repository;
        const where = buildKeyCondition(this.dataSource, metadata, input, key) as FindOptionsWhere<T> | undefined;
        const read = (lock: EntityRepositoryLockMode) => (where ? this.findOneForWrite(where, lock, { withDeleted: true }) : null);

        // without a lock at first: the one of a missing row is a gap lock on mysql, on which inserts deadlock
        const snapshot = await read('none');
        let stored = snapshot && await read('write-non-key');

        if (!stored) {
            const entity = copyEntity(metadata, input);

            try {
                return await this.readUpserted(await this.insertGuarded(entity, isInsertGuarded));
            } catch (e) {
                stored = isInsertGuarded && isEntityConflictError(e) ? await read('write-non-key') : null;

                if (!stored) {
                    throw e;
                }
            }
        }

        const entity = copyEntity(metadata, input);

        replaceStoredEntity(this.dataSource, metadata, entity, stored, key);

        const id = buildKeyCondition(this.dataSource, metadata, stored, [...this.primaryProperties]) as FindOptionsWhere<T>;
        const isStored = await writeStoredEntity(this.dataSource, entity, () => this.saveRow(entity));

        // `Repository.save` writes what differs from the row it reads: from the snapshot of the
        // transaction on mysql, which may hold no row or an older one than the locked read
        const isStale = !isStored || (!!snapshot && !isDeepStrictEqual(snapshot, stored));
        // after `saveRow`, whose override may change the entity
        const values = pickReplacedValues(metadata, entity, key) as Parameters<R['update']>[1];
        const isWritten = isStale && Object.keys(values).length > 0 ?
            await this.updateRow(id, values) :
            // without a column to replace a locked row is as it should be
            isStored || isRowLockSupported(this.dataSource);

        // the row is gone (better-sqlite3)
        if (!isWritten) {
            return this.readUpserted(await this.insertRow(copyEntity(metadata, input)));
        }

        return this.readUpserted(entity);
    }

    /**
     * The insert of an upsert, whose refusal is a conflict. Guarded, it runs
     * in a savepoint, since postgres aborts the transaction of a failed
     * statement. Not on better-sqlite3, where the savepoints of parallel
     * flows would overlap on the one connection.
     */
    private async insertGuarded(entity: T, isGuarded: boolean): Promise<T> {
        if (!isGuarded || !isRowLockSupported(this.dataSource)) {
            return this.persist(() => this.insertRow(entity));
        }

        return this.persist(() => this.transaction((nested) => nested.insertRow(entity), { join: false }));
    }

    /** The row an upsert wrote, as a read by id answers it before it is extended. */
    private async readUpserted(entity: T): Promise<T> {
        const where = buildKeyCondition(this.dataSource, this.repository.metadata, entity, [...this.primaryProperties]) as FindOptionsWhere<T>;
        // locked by the write already. A plain read may answer from a snapshot (mysql)
        const stored = await this.findOneForWrite(where, 'write-non-key', { withDeleted: true });

        // written in this transaction: missing only when a hook or a trigger took it
        if (!stored) {
            throw new Error(`The ${this.options.entity} is not stored after its upsert.`);
        }

        await this.hydrateKeys(stored);

        return stored;
    }

    /** Whether a row can be the one of the entity. Typeorm refuses an entity without its key. */
    private isRemovable(entity: T): boolean {
        const { metadata } = this.repository;
        const id = this.primaryProperty && metadata.primaryColumns[0]?.getEntityValue(entity);

        return hasPrimaryKey(metadata, entity) && (typeof id !== 'string' || this.isId(id));
    }

    /** Remove the rows of the entities, after `beforeRemove` of each in the same transaction. */
    private async removeRows(entities: T[], chunk: number): Promise<void> {
        await this.removeStoredRows(entities.filter((entity) => this.isRemovable(entity)), chunk);
    }

    /** `removeRows` without the check of the id: the entities were read from the database. */
    private async removeStoredRows(removable: T[], chunk: number): Promise<void> {
        if (removable.length === 0) {
            return;
        }

        // typeorm clears it, the contract keeps it, also when a later row is refused
        const restores = removable.map((entity) => rememberPrimaryKey(this.repository.metadata, entity));

        try {
            // the transaction of typeorm is enough, and the class may be one `withManager` can not build
            if (this.beforeRemove === TypeormEntityRepository.prototype.beforeRemove) {
                await this.persist(() => this.repository.remove(removable, { chunk }));

                return;
            }

            await this.persist(() => this.runBound(async (instance) => {
                for (const entity of removable) {
                    await instance.beforeRemove(entity, instance.repository.manager);
                }

                // the hook may have changed the key: the row to remove stays the one it ran for
                restores.forEach((restore) => restore());

                await instance.repository.remove(removable, { chunk });
            }));
        } finally {
            restores.forEach((restore) => restore());
        }
    }

    /**
     * Run a write of several statements in a transaction, joined when one is
     * open, on the instance bound to it.
     */
    private async runBound<O>(fn: (instance: this) => Promise<O>): Promise<O> {
        const { manager } = this.repository;

        return this.openTransaction((transaction) => fn(transaction === manager ?
            this :
            this.withManager(transaction, this.options.lock ?? 'none')));
    }

    /**
     * `runInTransaction` on the manager of the repository, which opens one on
     * better-sqlite3 too. Every flow shares the only connection there, so it
     * follows `save` and `remove` of typeorm: a transaction that any flow has
     * open is joined, since another one next to it fails. Parallel
     * writes there share a commit and a rollback.
     */
    private async openTransaction<O>(fn: (manager: EntityManager) => Promise<O>, join: boolean = true): Promise<O> {
        const { manager } = this.repository;

        if (isRowLockSupported(this.dataSource)) {
            return runInTransaction(manager, fn, { join });
        }

        const { isTransactionActive } = manager.queryRunner ?? this.dataSource.createQueryRunner();

        // on an open transaction typeorm sets a savepoint
        return isTransactionActive && join ? fn(manager) : manager.transaction(fn);
    }

    /** With an attribute store, the row and its attribute rows are written in one transaction. */
    private async writeRow(
        entity: T,
        write: (repository: Repository<T>) => Promise<T>,
        insert: boolean = false,
    ): Promise<T> {
        const { attributes } = this.options;

        return attributes ?
            saveWithAttributeStore<T>(this.repository, attributes, entity, { write, insert }) :
            write(this.repository);
    }

    private createConflictError(): EntityConflictError {
        return new EntityConflictError({ entity: this.options.entity });
    }

    /** The error of the contract for one of the driver, any other as it is. */
    private translateError(error: unknown): unknown {
        return translateDatabaseError(this.repository, this.options.entity, error) ?? error;
    }
}
