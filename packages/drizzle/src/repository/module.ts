/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import type { IMetadata } from '@rapiq/adapter-drizzle';
import { DrizzleAdapter, defineMetadata } from '@rapiq/adapter-drizzle';
import type {
    FiltersBuildInput,
    ICondition,
    IFilters,
    IQuery,
    QueryBuildInput,
} from '@rapiq/core';
import {
    Query,
    and,
    defineFilters,
    eq,
    inArray,
    not,
} from '@rapiq/core';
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
    EntityDeadlockError,
    EntityRelationError,
    EntityValidationError,
    defineEntityFilters,
    defineEntityQuery,
    defineEntityRemovalFilters,
    dropUnmatchableIds,
    isUUID,
    resolveChunkSize,
    resolveEntityPatch,
    resolveMergeData,
    resolveUpsertKey,
    splitUpsertEntities,
} from 'repoly';
import type { SQL } from 'drizzle-orm';
import {
    and as andSQL,
    eq as eqSQL,
    or as orSQL,
    relationsFilterToSQL,
    sql,
} from 'drizzle-orm';
import type { PgTable } from 'drizzle-orm/pg-core';
import {
    buildDatamodel,
    describeTable,
    findErrorProperty,
    findErrorRelation,
    getTable,
    getTableColumns,
    isDrizzleObject,
    isUnset,
    pickDefined,
    readDriverError,
    readErrorCode,
    readKey,
} from './helpers';
import { runInTransaction } from './transaction';
import type { DrizzleDatabase, DrizzleEntityRepositoryOptions, TableDescription } from './types';

/** The parameters postgres binds in one statement. */
const STATEMENT_PARAMETERS_MAX = 65_535;

const DEADLOCK_CODE = '40P01';

const LOCK_STRENGTHS = {
    read: 'share',
    write: 'update',
    'write-non-key': 'no key update',
} as const;

/**
 * The repository contract on a drizzle postgres database. What typeorm reads
 * from its entity metadata (primary key, unique keys, references) is read from
 * the table definition and the relations.
 */
export class DrizzleEntityRepository<T extends ObjectLiteral = ObjectLiteral> implements IEntityRepository<T> {
    protected readonly db: DrizzleDatabase;

    protected readonly options: DrizzleEntityRepositoryOptions;

    protected readonly table: PgTable;

    private readonly description: TableDescription;

    private readonly metadata: IMetadata;

    constructor(db: DrizzleDatabase, options: DrizzleEntityRepositoryOptions) {
        const { relations } = db._;

        this.db = db;
        this.options = options;
        this.table = getTable(relations, options.table);
        this.description = describeTable(relations, options.table);
        this.metadata = defineMetadata(buildDatamodel(relations), options.table);
    }

    async findMany(query?: QueryBuildInput<T> | IQuery): Promise<EntityRepositoryFindManyResult<T>> {
        const input = defineEntityQuery<T>(query);
        const adapter = new DrizzleAdapter({
            provider: 'pg',
            metadata: this.metadata,
            model: this.db.query[this.options.table]!,
        });
        const [data, total] = await adapter.findManyAndCount<T>(input);

        return { data, meta: { ...pickDefined(input.pagination), total } };
    }

    async findOneById(id: string): Promise<T | null> {
        const { primaryProperty } = this;

        if (!primaryProperty) {
            throw new TypeError(
                `A lookup by id requires a single primary property, the ${this.options.entity} has ${this.description.primaryProperties.length}.`,
            );
        }

        return this.findOneBy(eq(primaryProperty, id));
    }

    async findOneByName(name: string, options: EntityRepositoryLookupOptions = {}): Promise<T | null> {
        const {
            nameProperty = 'name' in getTableColumns(this.table) ? 'name' : false,
            scopeProperties = [],
        } = this.options;
        const { scope = {} } = options;

        if (nameProperty === false) {
            return null;
        }

        const unknown = Object.keys(scope).find((property) => !scopeProperties.includes(property));

        if (typeof unknown !== 'undefined') {
            throw new TypeError(`The property ${unknown} is no scope property of the ${this.options.entity}.`);
        }

        const isUnresolved = Object.values(scope).some((value) => typeof value === 'undefined');

        if (isUnresolved) {
            return null;
        }

        // no record: an object in the scope is a value, never operators
        const [entity] = await this.read(and(...Object.entries({ ...scope, [nameProperty]: name }).map(([property, value]) => (
            Array.isArray(value) ? inArray(property, value) : eq(property, value)
        ))), 1);

        return entity ?? null;
    }

    async findOneByIdOrName(idOrName: string, options?: EntityRepositoryLookupOptions): Promise<T | null> {
        // a name may be shaped like an id
        const entity = this.primaryProperty ? await this.findOneById(idOrName) : null;

        return entity ?? this.findOneByName(idOrName, options);
    }

    async findManyBy(where: FiltersBuildInput<T> | ICondition): Promise<T[]> {
        return this.read(where);
    }

    async findOneBy(where: FiltersBuildInput<T> | ICondition): Promise<T | null> {
        try {
            const [entity] = await this.read(where, 1, this.options.lock);

            return entity ?? null;
        } catch (e) {
            // the lock may be what a deadlock is resolved by
            throw readErrorCode(e) === DEADLOCK_CODE ? this.translateError(e) : e;
        }
    }

    create(data: Partial<T>): T {
        return pickDefined(data) as T;
    }

    merge(entity: T, data: Partial<T>, options?: EntityRepositoryMergeOptions): T {
        return Object.assign(entity, pickDefined(resolveMergeData(data, options, this.description.primaryProperties)));
    }

    async save(entity: T): Promise<T> {
        return this.persist(async () => {
            const where = this.buildPrimaryCondition(entity);

            if (!where) {
                return this.insertRow(entity);
            }

            return await this.updateRow(entity, where) ? entity : this.insertRow(entity, false);
        });
    }

    async insert(entity: T): Promise<T> {
        // completed and answered in place of the argument, which stays as it was
        const copy: T = Object.assign(Object.create(Object.getPrototypeOf(entity)), entity);

        return this.persist(() => this.insertRow(copy));
    }

    /**
     * One `INSERT ... ON CONFLICT ... DO UPDATE ... RETURNING`. A replaced row
     * gets what a new one would for a column the entity leaves out: the
     * default of the column or of `$defaultFn`, else null. An `$onUpdate` column
     * is renewed, whatever the entity carries. An override of `save` in
     * a subclass is not run.
     */
    async upsert(entity: T, options: EntityRepositoryUpsertOptions<T> = {}): Promise<T> {
        const [row] = await this.upsertMany([entity], { by: options.by });

        return row!;
    }

    /**
     * One statement as of `upsert` per chunk, in a transaction for
     * several entities. An entity whose key an earlier one of the chunk has starts
     * another statement.
     */
    async upsertMany(entities: T[], options: EntityRepositoryUpsertManyOptions<T> = {}): Promise<T[]> {
        const { primaryProperties, uniqueProperties } = this.description;
        const key = resolveUpsertKey(options.by, primaryProperties, uniqueProperties);
        const columns = getTableColumns(this.table);
        const chunkSize = Math.min(
            resolveChunkSize(options),
            // one row less: the update of a conflict binds what `$onUpdate` answers
            Math.floor(STATEMENT_PARAMETERS_MAX / Object.keys(columns).length) - 1,
        );
        const chunks = splitUpsertEntities(entities, chunkSize, (entity) => readKey(columns, entity, key));

        // of several rows a statement may leave one out (a trigger), which is an error after it
        if (entities.length <= 1) {
            return this.persist(() => this.upsertRows(entities, key));
        }

        return this.persist(() => this.transaction(async (repository) => {
            const output: T[] = [];

            for (const chunk of chunks) {
                output.push(...await repository.upsertRows(chunk, key));
            }

            return output;
        }));
    }

    /**
     * An `$onUpdate` column the patch does not name is renewed. A
     * `generatedAlwaysAs` column is refused like a key that is no column.
     * A value is data: an object of drizzle (an SQL expression, a column, a
     * query) is refused, drizzle would run it in the statement.
     *
     * One UPDATE with either value of `load`: the repository has no hook
     * for an update, drizzle has no subscriber, and `save` does nothing for
     * an entity that this statement leaves out, so nothing needs the row.
     * An override of `save` in a subclass is not run.
     *
     * @throws TypeError as the contract, and when a value of the patch is an
     * object of drizzle.
     */
    // eslint-disable-next-line @typescript-eslint/no-unused-vars -- the signature of the contract
    async updateById(id: string, patch: Partial<T>, _options?: EntityRepositoryByIdOptions): Promise<boolean> {
        const columns = getTableColumns(this.table);
        const where = this.buildIdCondition(id, 'An update');
        const values = resolveEntityPatch<T>(patch, (property) => (
            Object.hasOwn(columns, property) &&
            !columns[property]!.generated &&
            property !== this.primaryProperty
        ));
        const executable = Object.keys(values).find((property) => isDrizzleObject(values[property]));

        if (executable) {
            throw new TypeError(`The value of ${executable} in the patch is an SQL expression or another object of drizzle.`);
        }

        if (!where) {
            return false;
        }

        const key = { id: columns[this.primaryProperty!]! };

        // drizzle refuses an update without a value
        const rows = Object.keys(values).length === 0 ?
            await this.db.select(key).from(this.table).where(where).limit(1) :
            await this.persist(() => this.db.update(this.table).set(values).where(where).returning(key));

        return rows.length > 0;
    }

    /**
     * `load` matters with an override of `beforeRemove` only. By default
     * the row is then read by its id with `FOR UPDATE` and deleted in one
     * transaction (the open one is joined), on the instance of
     * `withDatabase`, and the hook runs for the row in between. An id
     * without a row answers `false` after the read. Of several callers one
     * gets `true` and runs the hook: the others wait for the lock and find
     * no row.
     *
     * With `load: false`, and without an override of the hook, it is one
     * DELETE whose answer tells whether it deleted a row: no read, no
     * transaction, no hook.
     *
     * An override of `remove` in a subclass is not run, as by `removeMany`.
     */
    async removeById(id: string, options: EntityRepositoryByIdOptions = {}): Promise<boolean> {
        const where = this.buildIdCondition(id, 'A removal');

        if (!where) {
            return false;
        }

        if (options.load === false || !this.isRemovalHooked) {
            const key = { id: getTableColumns(this.table)[this.primaryProperty!]! };
            const rows = await this.persist(() => this.db.delete(this.table).where(where).returning(key));

            return rows.length > 0;
        }

        return this.persist(() => this.transaction(async (repository) => {
            if (!await repository.runBeforeRemove(where)) {
                return false;
            }

            await repository.db.delete(repository.table).where(where);

            return true;
        }));
    }

    /**
     * One DELETE without an override of `beforeRemove`. With one the row is
     * read with `FOR UPDATE`, handed to the hook and deleted in one
     * transaction, on the instance of `withDatabase`.
     */
    async remove(entity: T): Promise<void> {
        const where = this.buildRemovalCondition(entity);

        if (!where) {
            return;
        }

        if (!this.isRemovalHooked) {
            await this.persist(() => this.db.delete(this.table).where(where));

            return;
        }

        await this.persist(() => this.transaction(async (repository) => {
            if (await repository.runBeforeRemove(where)) {
                await repository.db.delete(repository.table).where(where);
            }
        }));
    }

    /** Runs `save` per entity in a transaction. The chunk size is checked, but has no effect. */
    async saveMany(entities: T[], options?: EntityRepositoryChunkOptions): Promise<T[]> {
        resolveChunkSize(options);

        if (entities.length === 0) {
            return [];
        }

        return this.transaction(async (repository) => {
            const output: T[] = [];

            for (const entity of entities) {
                output.push(await repository.save(entity));
            }

            return output;
        });
    }

    /**
     * Runs `beforeRemove` for every stored row, each read with `FOR UPDATE`,
     * then deletes the rows, in one transaction. An override of `remove` is
     * not run: override this as well.
     */
    async removeMany(entities: T[], options?: EntityRepositoryChunkOptions): Promise<void> {
        const chunkSize = resolveChunkSize(options);
        const conditions = entities
            .map((entity) => this.buildRemovalCondition(entity))
            .filter((condition) => !!condition);

        if (conditions.length === 0) {
            return;
        }

        await this.persist(() => this.transaction(async (repository) => {
            if (repository.isRemovalHooked) {
                for (const condition of conditions) {
                    await repository.runBeforeRemove(condition);
                }
            }

            await repository.deleteRows(conditions, chunkSize);
        }));
    }

    /**
     * One DELETE. With an override of `beforeRemove` the matching rows are
     * read with `FOR UPDATE`, each is handed to the hook, and they are
     * deleted by their primary key, in one transaction on the instance of
     * `withDatabase`. `load: false` keeps the one DELETE without the hook.
     */
    async removeManyBy(
        where: FiltersBuildInput<T> | ICondition,
        options: EntityRepositoryRemoveManyByOptions = {},
    ): Promise<number> {
        const filters = this.dropUnmatchableIds(defineEntityRemovalFilters<T>(where));
        const condition = filters && this.buildCondition(filters);

        if (!condition) {
            return 0;
        }

        if (options.load === false || !this.isRemovalHooked) {
            const rows = await this.persist(() => this.db.delete(this.table).where(condition).returning({ removed: sql`1` }));

            return rows.length;
        }

        return this.persist(() => this.transaction(async (repository) => {
            const rows = await repository.db.select().from(repository.table).where(condition).for('update');
            // before the hook, which may change the entity
            const conditions = rows.map((row) => repository.buildPrimaryCondition(row)!);

            for (const row of rows) {
                await repository.beforeRemove(row as T, repository.db);
            }

            return repository.deleteRows(conditions);
        }));
    }

    /** Reads on the connection of the repository: in a transaction it sees the rows written there. */
    async validateRelations(data: Partial<T>): Promise<void> {
        const columns = getTableColumns(this.table);

        for (const {
            relation, 
            target, 
            properties, 
        } of this.description.references) {
            const values = properties.map(([source]) => data[source as keyof T] as unknown);
            const isUnreferenced = properties.some(([source], index) => (
                typeof values[index] === 'undefined' || (values[index] === null && !columns[source]!.notNull)
            ));

            if (isUnreferenced) {
                continue;
            }

            const [entity] = await this.readTable(
                target,
                and(...properties.map(([, property], index) => eq(property, values[index]))),
                1,
            );

            if (!entity) {
                throw new EntityRelationError({ message: `The ${relation} of the ${this.options.entity} does not exist.`, relation });
            }

            Object.assign(data, { [relation]: entity });
        }
    }

    /** Reads on the connection of the repository: in a transaction it sees the rows written there. */
    async checkUniqueness(data: Partial<T>, existing?: T): Promise<void> {
        const row: ObjectLiteral = { ...existing, ...pickDefined(data) };
        const own = existing && this.buildPrimaryCondition(existing) &&
            and(...this.description.primaryProperties.map((property) => eq(property, existing[property])));

        for (const key of this.description.uniqueProperties) {
            const isEmpty = key.every((property) => isUnset(row[property]));

            if (isEmpty) {
                continue;
            }

            const conditions = key.map((property) => eq(property, row[property] ?? null));
            const [taken] = await this.read(and(...conditions, ...(own ? [not(own)] : [])), 1);

            if (taken) {
                throw this.createConflictError();
            }
        }
    }

    /**
     * After a failed statement postgres refuses every other one: what may fail
     * and be survived belongs in a nested transaction with `join: false`, a
     * savepoint.
     */
    async transaction<R>(
        fn: (repository: this) => Promise<R>,
        options: EntityRepositoryTransactionOptions = {},
    ): Promise<R> {
        const { lock = this.options.lock ?? 'none', join } = options;

        return runInTransaction(this.db, (db) => fn(this.withDatabase(db, lock)), join);
    }

    /** The instance a transaction hands its callback. Override it in a class with another constructor. */
    protected withDatabase(db: DrizzleDatabase, lock: EntityRepositoryLockMode): this {
        const Constructor = this.constructor as new (db: DrizzleDatabase, options: DrizzleEntityRepositoryOptions) => this;

        return new Constructor(db, { ...this.options, lock });
    }

    /* eslint-disable @typescript-eslint/no-unused-vars -- the hook declares what an override receives */

    /**
     * Runs before a row is removed (by `remove`, `removeMany`, and
     * `removeById` unless it is called with `load: false`), e.g. to remove
     * the rows that depend on it. It gets the row as it is stored, read
     * with `FOR UPDATE`, and runs in the transaction of the removal: when
     * the row is refused, what the hook wrote is undone. It runs on the
     * instance of `withDatabase`, as a callback of `transaction` does, so
     * write through `db`, which is the transaction and the `this.db` of
     * that instance, and keep no state on the instance.
     */
    protected async beforeRemove(_entity: T, _db: DrizzleDatabase): Promise<void> {
        // nothing by default
    }

    /* eslint-enable @typescript-eslint/no-unused-vars */

    /** Without an override no row is read, and a single DELETE needs no transaction. */
    private get isRemovalHooked(): boolean {
        return this.beforeRemove !== DrizzleEntityRepository.prototype.beforeRemove;
    }

    /** Read the row with a write lock and hand it to `beforeRemove`. Answers whether there is one. */
    private async runBeforeRemove(where: SQL): Promise<boolean> {
        const [row] = await this.db.select().from(this.table).where(where).limit(1).for('update');

        if (!row) {
            return false;
        }

        await this.beforeRemove(row as T, this.db);

        return true;
    }

    /** Text is compared as the column does, not folded as in `findMany`. */
    private async read(
        where: FiltersBuildInput<T> | ICondition,
        limit?: number,
        lock: EntityRepositoryLockMode = 'none',
    ): Promise<T[]> {
        const filters = this.dropUnmatchableIds(defineEntityFilters<T>(where));

        if (!filters) {
            return [];
        }

        return await this.readTable(this.options.table, filters, limit, lock) as T[];
    }

    private async readTable(
        name: string,
        where: ICondition,
        limit?: number,
        lock: EntityRepositoryLockMode = 'none',
    ): Promise<ObjectLiteral[]> {
        const { relations } = this.db._;
        const { config } = this.createAdapter(name).execute(new Query({ filters: defineFilters(where) }));

        // rapiq answers a condition nothing can match with a limit of 0
        if (config.limit === 0) {
            return [];
        }

        if (lock === 'none') {
            return this.db.query[name]!.findMany({ ...config, ...(limit ? { limit } : {}) } as object);
        }

        // a relational query takes no lock
        const select = this.db.select().from(getTable(relations, name)).where(this.toSQL(name, config.where));

        return (limit ? select.limit(limit) : select).for(LOCK_STRENGTHS[lock]);
    }

    private dropUnmatchableIds(filters: IFilters): IFilters | undefined {
        return dropUnmatchableIds(filters, this.primaryProperty, this.isId);
    }

    /**
     * The condition of a statement on the table that is no read, undefined
     * when nothing can match it.
     *
     * @throws TypeError when no condition is left of the filters: the
     * statement would reach every row.
     */
    private buildCondition(filters: IFilters): SQL | undefined {
        const { config } = this.createAdapter(this.options.table).execute(new Query({ filters }));

        if (config.limit === 0) {
            return undefined;
        }

        const condition = this.toSQL(this.options.table, config.where);

        if (!condition) {
            throw new TypeError(`The condition on the ${this.options.entity} is empty.`);
        }

        return condition;
    }

    private createAdapter(name: string): DrizzleAdapter {
        return new DrizzleAdapter({
            provider: 'pg',
            metadata: name === this.options.table ? this.metadata : defineMetadata(buildDatamodel(this.db._.relations), name),
            caseSensitive: true,
        });
    }

    /** The filter of a relational query as the condition of any other statement. */
    private toSQL(name: string, where: Parameters<typeof relationsFilterToSQL>[1] | undefined): SQL | undefined {
        const { relations } = this.db._;
        const chunks = where &&
            relationsFilterToSQL(getTable(relations, name), where, relations[name]!.relations, relations, undefined).sql;

        return chunks && sql.join(chunks);
    }

    /** Delete rows by the conditions of their primary keys, and answer how many were. */
    private async deleteRows(conditions: SQL[], chunkSize: number = resolveChunkSize()): Promise<number> {
        let count = 0;

        for (let i = 0; i < conditions.length; i += chunkSize) {
            const rows = await this.db
                .delete(this.table)
                .where(orSQL(...conditions.slice(i, i + chunkSize)))
                .returning({ removed: sql`1` });

            count += rows.length;
        }

        return count;
    }

    /** The one statement of an upsert, for entities of which no two have the same key. */
    private async upsertRows(entities: T[], key: string[]): Promise<T[]> {
        if (entities.length === 0) {
            return [];
        }

        const columns = getTableColumns(this.table);
        const replaced = Object.keys(columns).filter((property) => (
            !this.description.primaryProperties.includes(property) &&
            !key.includes(property) &&
            !columns[property]!.generated &&
            !columns[property]!.generatedIdentity &&
            // drizzle renews one that is left out
            !columns[property]!.onUpdateFn
        ));
        const renewed = Object.keys(columns).find((property) => columns[property]!.onUpdateFn);
        const values = Object.fromEntries((replaced.length > 0 ? replaced : key)
            .map((property) => [property, sql`excluded.${sql.identifier(columns[property]!.name)}`]));
        // without a column to replace it would answer no row: renew one, or set the key to what it is
        const set = replaced.length === 0 && renewed ? { [renewed]: columns[renewed]!.onUpdateFn!() } : values;
        const insert = this.db.insert(this.table);

        // drizzle leaves out an identity that is always generated, and the entity would be a new row
        const isIdentity = key.some((property) => columns[property]!.generatedIdentity?.type === 'always');

        if (isIdentity) {
            insert.overridingSystemValue();
        }

        const rows = await insert
            .values(entities.map((entity) => this.pickInsertColumns(entity)))
            .onConflictDoUpdate({
                target: key.map((property) => columns[property]!),
                set,
            })
            .returning();

        // one a trigger skipped is not answered, and the others can not be told apart by their position
        if (rows.length !== entities.length) {
            throw new Error(`A row of the ${this.options.entity} is not stored after its upsert.`);
        }

        return rows as unknown as T[];
    }

    /** Answers whether a row was updated, and sets on the entity what the store generated. */
    private async updateRow(entity: T, where: SQL): Promise<boolean> {
        const columns = getTableColumns(this.table);
        // a loaded entity carries the old update date, which would be written back
        const values = Object.fromEntries(Object.entries(this.pickColumns(entity)).filter(([property]) => (
            !this.description.primaryProperties.includes(property) && !columns[property]!.onUpdateFn
        )));

        // drizzle refuses an update without a value
        if (Object.keys(values).length === 0) {
            const rows = await this.db.select().from(this.table).where(where);

            return rows.length > 0;
        }

        const [row] = await this.db.update(this.table).set(values).where(where).returning();

        if (!row) {
            return false;
        }

        Object.assign(entity, Object.fromEntries(Object.entries(row).filter(([property]) => (
            columns[property]!.onUpdateFn || columns[property]!.generated
        ))));

        return true;
    }

    /**
     * Sets every column as it is stored. `isComplete` is false for a save under
     * an own key, which sets only what the store generated: null can not be
     * told from an update there.
     */
    private async insertRow(entity: T, isComplete: boolean = true): Promise<T> {
        const values = this.pickInsertColumns(entity);
        const [row] = await this.db.insert(this.table).values(values).returning();

        return Object.assign(entity, Object.fromEntries(Object.entries(row!)
            .filter(([property, value]) => isComplete || (isUnset(values[property]) && value !== null))));
    }

    /** The properties a write may name: a generated column is refused by the database. */
    private pickColumns(entity: T): ObjectLiteral {
        const columns = getTableColumns(this.table);

        return Object.fromEntries(Object.entries(pickDefined(entity)).filter(([property]) => (
            property in columns && !columns[property]!.generated
        )));
    }

    /** Without a primary property that is null, which the database generates. */
    private pickInsertColumns(entity: T): ObjectLiteral {
        return Object.fromEntries(Object.entries(this.pickColumns(entity))
            .filter(([property, value]) => value !== null || !this.description.primaryProperties.includes(property)));
    }

    /** Undefined when a property of the primary key is unset: the entity is a new row. */
    private buildPrimaryCondition(entity: ObjectLiteral): SQL | undefined {
        const { primaryProperties } = this.description;
        const columns = getTableColumns(this.table);

        const isNew = primaryProperties.some((property) => isUnset(entity[property]));

        if (isNew) {
            return undefined;
        }

        return andSQL(...primaryProperties.map((property) => eqSQL(columns[property]!, entity[property])));
    }

    /**
     * The condition of a write by id, undefined when no row can have the id.
     *
     * @throws TypeError when the primary key is composite, or the id is no string.
     */
    private buildIdCondition(id: string, action: string): SQL | undefined {
        const { primaryProperty } = this;

        if (!primaryProperty) {
            throw new TypeError(
                `${action} by id requires a single primary property, the ${this.options.entity} has ${this.description.primaryProperties.length}.`,
            );
        }

        if (typeof id !== 'string') {
            throw new TypeError(`The ${primaryProperty} is no string.`);
        }

        if (!this.isId(id)) {
            return undefined;
        }

        return eqSQL(getTableColumns(this.table)[primaryProperty]!, id);
    }

    /** Undefined when no row can be the one of the entity: its primary key is unset, or an id `isId` refuses. */
    private buildRemovalCondition(entity: T): SQL | undefined {
        const id = this.primaryProperty && entity[this.primaryProperty];

        return typeof id === 'string' && !this.isId(id) ? undefined : this.buildPrimaryCondition(entity);
    }

    /**
     * Run a write, and answer what postgres refuses with the error of the
     * contract: a unique violation with a conflict, a
     * foreign key violation (a reference to nothing, a removal of a row that
     * is still referred to) with a relation error, a value a column does not
     * take with a validation error, and a deadlock.
     */
    private async persist<O>(write: () => Promise<O>): Promise<O> {
        try {
            return await write();
        } catch (e) {
            throw this.translateError(e);
        }
    }

    private translateError(cause: unknown): unknown {
        const error = readDriverError(cause);
        const { entity } = this.options;

        switch (error?.code) {
            case '23505':
                return this.createConflictError(cause);
            // the second is the one of a RESTRICT rule since postgres 18
            case '23503':
            case '23001':
                return new EntityRelationError({
                    entity,
                    relation: findErrorRelation(this.db._.relations, error),
                    cause,
                });
            case DEADLOCK_CODE:
                return new EntityDeadlockError({ entity, cause });
            case '23502':
            case '23514':
                return new EntityValidationError({
                    entity,
                    property: findErrorProperty(this.table, error),
                    cause,
                });
            default:
                // class 22, a data exception: too long, out of range, malformed. It names no column
                return error?.code.startsWith('22') ? new EntityValidationError({ entity, cause }) : cause;
        }
    }

    private createConflictError(cause?: unknown): EntityConflictError {
        return new EntityConflictError({ entity: this.options.entity, cause });
    }

    private get primaryProperty(): string | undefined {
        const { primaryProperties } = this.description;

        return primaryProperties.length === 1 ? primaryProperties[0] : undefined;
    }

    private get isId(): (value: string) => boolean {
        return this.options.isId ?? isUUID;
    }
}
