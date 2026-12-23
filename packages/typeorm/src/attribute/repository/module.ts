/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import type { FiltersBuildInput, ICondition } from '@rapiq/core';
import { and, eq, inArray } from '@rapiq/core';
import type { EntityRepositoryRemoveManyOptions } from 'repoly';
import {
    AttributeKind,
    EntityNotFoundError,
    EntityValidationError,
    decodeAttributeRow,
    decodeAttributeValue,
    defineEntityFilters,
    encodeAttributeValue,
    isUUID,
    resolveChunkSize,
} from 'repoly';
import type {
    EntityManager,
    FindOptionsWhere,
    Repository,
    SelectQueryBuilder,
} from 'typeorm';
import { isRowLockSupported } from 'typeorm-extension';
import { bindRepository, insertEntity, resolveLockMode } from '../../repository/helpers';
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
 * lock, in a transaction of its own or the one that is open (on
 * better-sqlite3 in none, the bound is racy there). `save` of a row with an
 * id updates it and refuses one that is not stored any more
 * (`EntityNotFoundError`); what such a row leaves out (its value, its
 * parent) stays as it is stored. A new row has to name its parent, which has
 * to be stored. `insert`
 * stores a row with an id of its own. The row a write answers is the stored
 * one, read back in the transaction.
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

    /** An internal row is ignored like one that is not stored. */
    override async remove(entity: T): Promise<void> {
        const { id } = entity;

        if (!id) {
            return;
        }

        const [row] = await super.findManyBy(this.restrictToCustomRows(eq('id', id)));

        if (row) {
            await super.remove(entity);
        }
    }

    /** Internal rows are ignored, as by `remove`. */
    override async removeMany(entities: T[], options?: EntityRepositoryRemoveManyOptions): Promise<void> {
        const chunkSize = resolveChunkSize(options);
        const ids = entities.map(({ id }) => id).filter((id) => !!id);
        const customIds = new Set<string>();
        // a server compares a uuid without regard to case, the text column of better-sqlite3 does not
        const isFolded = isRowLockSupported(this.dataSource);
        const normalize = (id: string) => (isFolded && isUUID(id) ? id.toLowerCase() : id);

        for (let i = 0; i < ids.length; i += chunkSize) {
            const rows = await super.findManyBy(this.restrictToCustomRows(inArray('id', ids.slice(i, i + chunkSize))));

            rows.forEach(({ id }) => customIds.add(normalize(id)));
        }

        await super.removeMany(entities.filter(({ id }) => !!id && customIds.has(normalize(id))), { chunkSize });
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
            (await this.findStoredRow(this.repository, entity.id, false))[foreignKey];

        const run = async (transaction: EntityManager): Promise<T> => {
            const repository: Repository<T> = bindRepository(transaction, this.repository);

            // the first read of the transaction, when this write opened it
            let parentId = givenParentId;
            let parent = await readAttributeParent(transaction, store, parentId);
            const current = isUpdate ? await this.findStoredRow(repository, entity.id, hasLocks) : undefined;

            // a stored value over the bound (lowered since) does not keep its row from being renamed or moved
            if (current && hasValue) {
                const { value, valueType } = encodeAttributeValue(entity.value);

                if (value !== current.value || valueType !== current.valueType) {
                    assertAttributeCustomValue(store, entity.value);
                }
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
            const { id } = isInsert ? await insertEntity(repository, row) : await repository.save(row);

            // the answer is the stored row: what `save` of typeorm hands back
            // holds null for each nullable column the caller left out
            return repository.findOneOrFail({ where: { id } as FindOptionsWhere<T>, loadEagerRelations: false });
        };

        // the locks, the reads and the write share one transaction
        const stored = await runInTransaction(manager, run);

        delete entity.valueHash;
        decoded.delete(entity);

        return this.decode(Object.assign(entity, stored));
    }

    /**
     * The stored row of an update, with the hash no read selects, which the
     * write compares. `save` of typeorm inserts a row it does not find: a
     * stale update of a row deleted meanwhile would add a key past the count,
     * so the row is read under the lock of the parent and a missing one
     * refused.
     */
    private async findStoredRow(
        repository: Repository<T>,
        id: string,
        lock: boolean,
    ): Promise<T & Record<string, any>> {
        const mode = resolveLockMode(lock ? 'write-non-key' : 'none', repository.manager.dataSource.options.type);
        const qb = repository.createQueryBuilder('attribute')
            .addSelect('attribute.valueHash')
            .where('attribute.id = :id', { id })
            .andWhere('attribute.kind = :kind', { kind: AttributeKind.CUSTOM });

        if (mode) {
            qb.setLock(mode);
        }

        const current = await qb.getOne();

        if (!current) {
            throw new EntityNotFoundError({ entity: this.options.entity });
        }

        return current;
    }
}
