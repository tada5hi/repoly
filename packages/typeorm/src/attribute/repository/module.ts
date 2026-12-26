/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import type { FiltersBuildInput, ICondition } from '@rapiq/core';
import { and, eq } from '@rapiq/core';
import type { EntityRepositoryByIdOptions, EntityRepositoryChunkOptions, EntityRepositoryRemoveManyByOptions } from 'repoly';
import {
    AttributeKind,
    EntityNotFoundError,
    EntityValidationError,
    decodeAttributeRow,
    decodeAttributeValue,
    defineEntityFilters,
    defineEntityRemovalFilters,
    resolveEntityPatch,
} from 'repoly';
import type {
    EntityManager,
    FindOptionsWhere,
    Repository,
    SelectQueryBuilder,
} from 'typeorm';
import { isRowLockSupported } from 'typeorm-extension';
import {
    bindRepository,
    insertEntity,
    resolveLockMode,
    writeStoredEntity,
} from '../../repository/helpers';
import { TypeormEntityRepository } from '../../repository/module';
import { runInTransaction } from '../../transaction/module';
import { createAttributeCapacityError, readAttributeParent } from '../capacity/module';
import { encodeAttributeColumns } from '../columns/helpers';
import type { AttributeColumns } from '../columns/types';
import type { AttributeRow } from '../entity/types';
import {
    assertAttributeCustomKey,
    assertAttributeCustomValue,
    buildAttributeScope,
    getAttributeCustomKeysMax,
    getAttributeScopeProperties,
} from '../store/helpers';
import type { TypeormAttributeRepositoryOptions } from './types';

/**
 * The rows `decode` has seen: decoding one twice would read a decoded text
 * as its stored form again.
 */
const decoded = new WeakSet<object>();

/**
 * The custom attribute rows of an entity as a repository of their own. The
 * internal rows of the same table (the properties of the parent) are not
 * served. A row is stored as canonical text with its type and read back
 * decoded; `save` and `insert` store the encoded form of the row they are
 * handed, which keeps its decoded value.
 *
 * The rows belong to the store of the options, the one the repository of
 * the parent writes through: a name the store lists as unhashed gets no
 * hash here either, and a write sets the scope properties of the row to the
 * ones of its parent, whatever the row carries.
 *
 * A write locks the parent row first and counts its custom rows under that
 * lock, in a transaction of its own or the one that is open. On
 * better-sqlite3 it takes no lock and opens no transaction: its statements
 * run in the one that is open on the connection (the one of `transaction`
 * or `saveMany` of a repository), and in none otherwise. The bound is racy
 * there either way. `save` of a row with an
 * id updates it and refuses one that is not stored any more
 * (`EntityNotFoundError`); what such a row leaves out (its value, its
 * parent) stays as it is stored. A new row has to name its parent, which has
 * to be stored. `insert`
 * stores a row with an id of its own. The row a write answers is the stored
 * one, read back in the transaction.
 *
 * In a transaction on a driver with row locks the stored row of an update
 * is read with a lock, before and after its write: on mysql (REPEATABLE
 * READ) a plain read answers from the snapshot of the transaction, which
 * misses a row another one stored since. `Repository.save` reads plainly
 * and would insert such a row: the insert is refused and one UPDATE writes
 * the columns that differ, for which a subscriber of typeorm gets the event
 * without an entity. An update that leaves the parent out locks such a row
 * before its parent, the inverse of every other write: name the parent
 * where a concurrent writer of it may hold the parent.
 *
 * `removeById` reads the row as it is stored: an override of `beforeRemove`
 * gets it without its value decoded.
 *
 * A subclass that overrides `restrictQuery`, `extendOne` or `extendMany` has to
 * call `super`. A lookup by name answers null unless `nameProperty` is set: a
 * name is unique per parent only.
 */
export abstract class TypeormAttributeRepository<
    T extends AttributeRow,
    R extends Repository<T> = Repository<T>,
> extends TypeormEntityRepository<T, R> {
    declare protected options: TypeormAttributeRepositoryOptions;

    protected constructor(repository: R, options: TypeormAttributeRepositoryOptions) {
        super(repository, {
            nameProperty: false,
            ...options,
            // without its type a value can not be decoded
            requiredProperties: [...new Set([...(options.requiredProperties ?? ['id']), 'valueType'])],
        });
    }

    override async findOneBy(where: FiltersBuildInput<T> | ICondition): Promise<T | null> {
        const entity = await super.findOneBy(this.restrictToCustomRows(where));

        return entity ? this.decode(entity) : null;
    }

    override async findManyBy(where: FiltersBuildInput<T> | ICondition): Promise<T[]> {
        const entities = await super.findManyBy(this.restrictToCustomRows(where));

        return entities.map((entity) => this.decode(entity));
    }

    /**
     * The write of `save` for a row that carries the id and the patch: it
     * locks the parent, reads the stored row under that lock, checks and
     * encodes the value, and leaves what the patch does not name as it is
     * stored. A row that is not stored (any more), and an internal one,
     * answers `false`; none is inserted. A row another transaction stored
     * after the first plain read of the open one (mysql, whose plain reads
     * answer from a snapshot) is updated like any other: see `save`. The
     * patch takes the name, the value and the parent. What the write sets
     * itself (`kind`, `valueType`, `valueHash`, the scope properties) throws
     * a `TypeError`.
     *
     * `load: false` is not served: one UPDATE would store a value without
     * its encoding, its hash and the checks under the lock of the parent.
     *
     * @throws TypeError as the contract, and always with `load: false`.
     */
    override async updateById(id: string, patch: Partial<T>, options: EntityRepositoryByIdOptions = {}): Promise<boolean> {
        if (options.load === false) {
            throw new TypeError(`The ${this.options.entity} can not be updated by id without loading it: its value is encoded by save.`);
        }

        const where = this.buildIdCondition(id, 'An update');
        const values = resolveEntityPatch<T>(patch, (property) => this.isUpdatableProperty(property));

        // answers whether the custom row exists
        if (!where || Object.keys(values).length === 0) {
            return super.updateById(id, {});
        }

        try {
            await this.persist(() => this.saveRow({ ...values, id } as T));

            return true;
        } catch (e) {
            // the stored row is read under the lock of the parent, and refused when it is gone then or by the write
            if (e instanceof EntityNotFoundError) {
                return false;
            }

            throw e;
        }
    }

    /** An internal row is ignored like one that is not stored. */
    override async remove(entity: T): Promise<void> {
        await this.removeMany([entity]);
    }

    /** Internal rows are ignored, as by `remove`. */
    override async removeMany(entities: T[], options?: EntityRepositoryChunkOptions): Promise<void> {
        const custom: T[] = [];

        for (const entity of entities) {
            // one by one: the database decides which row an id names (case, collation)
            const [row] = entity.id ? await super.findManyBy(this.restrictToCustomRows(eq('id', entity.id))) : [];

            if (row) {
                custom.push(entity);
            }
        }

        await super.removeMany(custom, options);
    }

    /** Internal rows are not matched, as by `findManyBy`. */
    override async removeManyBy(
        where: FiltersBuildInput<T> | ICondition,
        options?: EntityRepositoryRemoveManyByOptions,
    ): Promise<number> {
        // before the conjunct, which would make an empty condition one
        return super.removeManyBy(this.restrictToCustomRows(defineEntityRemovalFilters<T>(where)), options);
    }

    /**
     * Not served: a key can name an internal row, and replacing a row would
     * lock it before its parent. Write the attribute through the repository of the parent,
     * whose store replaces it by its name.
     *
     * @throws TypeError always.
     */
    override async upsertMany(): Promise<T[]> {
        throw new TypeError(`The ${this.options.entity} can not be upserted: write it through the store of its parent.`);
    }

    /** The name, the value and the parent: every other column is set by the write itself. */
    protected override isUpdatableProperty(property: string): boolean {
        const written = ['kind', 'valueType', 'valueHash', ...getAttributeScopeProperties(this.options.store).map(([, to]) => to)];

        return !written.includes(property) && super.isUpdatableProperty(property);
    }

    /**
     * An internal row is not removed by `removeById`, with and without its
     * read: the condition names the custom rows alone.
     */
    protected override buildIdCondition(id: string, action: string): FindOptionsWhere<T> | undefined {
        const where = super.buildIdCondition(id, action);

        return where && ({ ...where, kind: AttributeKind.CUSTOM } as FindOptionsWhere<T>);
    }

    protected override async saveRow(entity: T): Promise<T> {
        return this.writeCustomRow(entity, false);
    }

    protected override async insertRow(entity: T): Promise<T> {
        return this.writeCustomRow(entity, true);
    }

    protected override async extendOne(entity: T): Promise<void> {
        this.decode(entity);
    }

    protected override async extendMany(entities: T[]): Promise<void> {
        for (const entity of entities) {
            this.decode(entity);
        }
    }

    protected override restrictQuery(qb: SelectQueryBuilder<T>): void {
        qb.andWhere(`${this.options.alias}.kind = :attributeKind`, { attributeKind: AttributeKind.CUSTOM });
    }

    /** A conjunct next to the condition of the caller, so that none of it (an OR, its own `kind`) serves an internal row. */
    private restrictToCustomRows(where: FiltersBuildInput<T> | ICondition): ICondition {
        return and(defineEntityFilters<T>(where), eq('kind', AttributeKind.CUSTOM));
    }

    private decode(entity: T): T {
        if (!decoded.has(entity)) {
            decodeAttributeRow(entity);
            decoded.add(entity);
        }

        return entity;
    }

    private async writeCustomRow(entity: T, isInsert: boolean): Promise<T> {
        const { manager } = this.repository;
        const { store } = this.options;
        const { foreignKey } = store;
        const hasLocks = isRowLockSupported(manager.dataSource);
        const record = entity as Record<string, any>;
        const isUpdate = !isInsert && !!entity.id;
        const hasParent = typeof record[foreignKey] !== 'undefined' && record[foreignKey] !== null;

        if (typeof entity.name !== 'undefined') {
            assertAttributeCustomKey(entity.name);
        }

        // a row can hold null, unlike a key of the map, where it deletes
        const hasValue = typeof entity.value !== 'undefined' && entity.value !== null;

        // the value of an update is compared with the stored one first
        if (!isUpdate && hasValue) {
            assertAttributeCustomValue(store, entity.value);
        }

        if (!isUpdate && !hasParent) {
            throw new EntityValidationError(`The ${this.options.entity} has to name its parent (${foreignKey}).`);
        }

        // an update that leaves the parent out stays with the one of the stored
        // row. Read before the transaction opens: a read without a lock in it
        // would fix the snapshot on mysql
        const givenParentId = hasParent ?
            record[foreignKey] :
            (await this.findStoredParentRow(entity.id))[foreignKey];

        const run = async (transaction: EntityManager): Promise<T> => {
            const repository: Repository<T> = bindRepository(transaction, this.repository);

            // the first read of the transaction, when this write opened it
            let parentId = givenParentId;
            let parent = await readAttributeParent(transaction, store, parentId);
            const current = isUpdate ? await this.findStoredRow(repository, entity.id, { lock: hasLocks, hash: true }) : undefined;

            if (current && hasValue) {
                assertAttributeCustomValue(store, entity.value, current);
            }

            // the row moved between the read without a lock and its lock, under
            // which it stays where it is. These locks are taken row first, the
            // inverse of the usual order: a writer that holds the new parent and
            // waits for this row deadlocks with it, and the database aborts one
            if (current && !hasParent && current[foreignKey] !== parentId) {
                parentId = current[foreignKey];
                parent = await readAttributeParent(transaction, store, parentId);
            }

            if (!parent) {
                throw new EntityValidationError(`The parent of the ${this.options.entity} (${foreignKey} ${parentId}) is not stored.`);
            }

            // a new row, and one the caller moves to another parent, adds a key
            const isMoved = !!current && current[foreignKey] !== parentId;

            if (!current || isMoved) {
                const max = getAttributeCustomKeysMax(store);
                const count = await repository.countBy({
                    [foreignKey]: parentId,
                    kind: AttributeKind.CUSTOM,
                } as FindOptionsWhere<T>);

                if (count >= max) {
                    throw createAttributeCapacityError(max);
                }
            }

            const name = entity.name ?? current?.name;
            const hashed = !store.unhashed?.includes(name as string);
            const isKept = !!current && typeof entity.value === 'undefined';
            let columns: Partial<AttributeColumns> = {};

            if (!isKept) {
                columns = encodeAttributeColumns(entity.value, { hashed });
            } else if (name !== current?.name) {
                // the value stays, but whether it has a hash follows the name
                columns = encodeAttributeColumns(decodeAttributeValue(current?.valueType, current?.value), { hashed });
            }

            // typeorm compares with a row it loads without the hash: an unchanged one would be written again
            if (current && columns.valueHash === (current.valueHash ?? null)) {
                delete columns.valueHash;
            }

            // the hash is computed here, never taken from the caller
            const data = { ...entity };

            delete data.valueHash;

            const row = {
                ...data,
                ...columns,
                ...buildAttributeScope(store, parent),
                kind: AttributeKind.CUSTOM,
            } as T;
            let isStored = true;

            if (isInsert) {
                await insertEntity(repository, row);
            } else if (current) {
                // typeorm inserts a row it does not find: without a row lock another
                // flow may have removed the stored one since it was read
                isStored = await writeStoredEntity(manager.dataSource, row, () => repository.save(row));

                // refused under the lock of the row: it is stored, and the plain read
                // of `Repository.save` missed it in the snapshot of the transaction (mysql)
                if (!isStored && hasLocks) {
                    await this.updateStoredRow(repository, current, row);
                    isStored = true;
                }
            } else {
                await repository.save(row);
            }

            if (!isStored) {
                throw new EntityNotFoundError({ entity: this.options.entity });
            }

            const { id } = row;

            // the answer is the stored row: what `save` of typeorm hands back
            // holds null for each nullable column the caller left out. Under a lock,
            // since a plain read misses a row that is not in the snapshot (mysql)
            return this.findStoredRow(repository, id, { lock: hasLocks, hash: false });
        };

        // the locks, the reads and the write share one transaction
        const stored = await runInTransaction(manager, run);

        delete entity.valueHash;
        decoded.delete(entity);

        return this.decode(Object.assign(entity, stored));
    }

    /**
     * The stored row of an update that names no parent, read for its parent
     * before the transaction of the write opens. In a transaction that is
     * open already a plain read answers from its snapshot on mysql
     * (REPEATABLE READ), so a row it misses is read again with a lock, which
     * answers what is committed. That one read takes the lock of the row
     * before the one of its parent: a writer that holds the parent and waits
     * for the row deadlocks with it, and the database aborts one. Naming the
     * parent keeps the order.
     */
    private async findStoredParentRow(id: string): Promise<T & Record<string, any>> {
        const { manager } = this.repository;
        const current = await this.readStoredRow(this.repository, id, { lock: false, hash: false });

        // typeorm refuses a locking read outside of a transaction, where a plain one is current
        if (current || !manager.queryRunner?.isTransactionActive || !isRowLockSupported(manager.dataSource)) {
            return this.requireStoredRow(current);
        }

        return this.findStoredRow(this.repository, id, { lock: true, hash: false });
    }

    /**
     * The stored row of an update, on request with the hash no read selects,
     * which the write compares. `save` of typeorm inserts a row it does not
     * find: a stale update of a row deleted meanwhile would add a key past
     * the count, so the row is read under the lock of the parent and a
     * missing one refused. With `lock` it has to run in a transaction, on a
     * driver with row locks.
     */
    private async findStoredRow(
        repository: Repository<T>,
        id: string,
        options: { lock: boolean, hash: boolean },
    ): Promise<T & Record<string, any>> {
        return this.requireStoredRow(await this.readStoredRow(repository, id, options));
    }

    private requireStoredRow(row: T | null): T & Record<string, any> {
        if (!row) {
            throw new EntityNotFoundError({ entity: this.options.entity });
        }

        return row;
    }

    /** The custom row of an id as it is stored, never an internal one. */
    private async readStoredRow(
        repository: Repository<T>,
        id: string,
        options: { lock: boolean, hash: boolean },
    ): Promise<T | null> {
        const mode = resolveLockMode(options.lock ? 'write-non-key' : 'none', repository.manager.dataSource.options.type);
        const qb = repository.createQueryBuilder('attribute')
            .where('attribute.id = :id', { id })
            .andWhere('attribute.kind = :kind', { kind: AttributeKind.CUSTOM });

        if (options.hash) {
            qb.addSelect('attribute.valueHash');
        }

        if (mode) {
            qb.setLock(mode);
        }

        return qb.getOne();
    }

    /**
     * The write of a row `Repository.save` did not find, as one UPDATE of the
     * columns that differ from the stored row, which the caller holds the
     * lock of. None is run when nothing differs, as by `save`. A subscriber
     * of typeorm gets the event without an entity.
     */
    private async updateStoredRow(repository: Repository<T>, current: T, row: T): Promise<void> {
        const values: Record<string, any> = {};

        for (const column of repository.metadata.columns) {
            const isWritten = column.isUpdate &&
                !column.isPrimary &&
                !column.isVirtual &&
                !column.isCreateDate &&
                !column.isUpdateDate &&
                !column.isDeleteDate &&
                !column.isVersion;
            const value = isWritten ? column.getEntityValue(row) : undefined;

            if (typeof value !== 'undefined' && value !== column.getEntityValue(current)) {
                column.setEntityValue(values, value);
            }
        }

        if (Object.keys(values).length > 0) {
            await repository.update({ id: current.id, kind: AttributeKind.CUSTOM } as FindOptionsWhere<T>, values);
        }
    }
}
