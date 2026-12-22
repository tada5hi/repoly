/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import {
    AttributeKind,
    EntityNotFoundError,
    decodeAttributeRow,
    decodeAttributeValue,
} from '@repoly/core';
import type {
    EntityManager,
    FindOptionsWhere,
    Repository,
    SelectQueryBuilder,
} from 'typeorm';
import { isRowLockSupported } from 'typeorm-extension';
import { insertEntity, resolveLockMode } from '../../repository/helpers';
import { TypeormEntityRepository } from '../../repository/module';
import { runInTransaction } from '../../transaction/module';
import { createAttributeCapacityError, readAttributeParent } from '../capacity/module';
import { encodeAttributeColumns } from '../columns/helpers';
import type { AttributeRow } from '../entity/types';
import { assertAttributeNames, buildAttributeScope, getAttributeCustomKeysMax } from '../store/helpers';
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
 * hash here either, and a write sets the scope columns of the row to the
 * ones of its parent, whatever the row carries.
 *
 * A write locks the parent row first and counts its custom rows under that
 * lock, in a transaction of its own or the one that is open (on
 * better-sqlite3 in none, the bound is racy there). `save` of a row with an
 * id updates it and refuses one that is not stored any more
 * (`EntityNotFoundError`); what such a row leaves out (its value, its
 * parent) stays as it is stored. `insert` stores a row with an id of its
 * own.
 *
 * A subclass that overrides `applyScope`, `extendOne` or `extendMany` has to
 * call `super`. A lookup by name answers null unless `nameColumn` is set: a
 * name is unique per parent only.
 */
export abstract class TypeormAttributeRepository<
    T extends AttributeRow,
    R extends Repository<T> = Repository<T>,
> extends TypeormEntityRepository<T, R> {
    declare protected options: TypeormAttributeRepositoryOptions;

    protected constructor(repository: R, options: TypeormAttributeRepositoryOptions) {
        super(repository, {
            nameColumn: false,
            ...options,
            // without its type a value can not be decoded
            requiredColumns: [...new Set([...(options.requiredColumns ?? ['id']), 'valueType'])],
        });
    }

    override async findOneBy(where: Record<string, any>): Promise<T | null> {
        const entity = await super.findOneBy({ ...where, kind: AttributeKind.CUSTOM });

        return entity ? this.decode(entity) : null;
    }

    override async findManyBy(where: Record<string, any>): Promise<T[]> {
        const entities = await super.findManyBy({ ...where, kind: AttributeKind.CUSTOM });

        return entities.map((entity) => this.decode(entity));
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

    protected override applyScope(qb: SelectQueryBuilder<T>): void {
        qb.andWhere(`${this.options.alias}.kind = :attributeKind`, { attributeKind: AttributeKind.CUSTOM });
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

        if (typeof entity.name !== 'undefined') {
            assertAttributeNames([entity.name]);
        }

        const run = async (transaction: EntityManager): Promise<[stored: T, current?: T]> => {
            const repository: Repository<T> = transaction === manager ?
                this.repository :
                transaction.withRepository(this.repository);

            // an update that leaves the parent out stays with the one of the stored row
            const parentId = isUpdate && typeof record[foreignKey] === 'undefined' ?
                (await this.findStoredRow(repository, entity.id, false))[foreignKey] :
                record[foreignKey];

            // the first locking read of the transaction
            const parent = parentId ? await readAttributeParent(transaction, store, parentId) : undefined;
            const current = isUpdate ? await this.findStoredRow(repository, entity.id, hasLocks) : undefined;

            // a new row, and one the caller moves to another parent, adds a key
            const isMoved = !!current &&
                typeof record[foreignKey] !== 'undefined' &&
                current[foreignKey] !== parentId;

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
            const row: T = {
                ...entity,
                // an update that leaves the value out keeps the stored one
                ...(current && typeof entity.value === 'undefined' ?
                    {} :
                    encodeAttributeColumns(entity.value, { hashed: !store.unhashed?.includes(name as string) })),
                ...(parent ? buildAttributeScope(store, parent) : {}),
                kind: AttributeKind.CUSTOM,
            };

            return [isInsert ? await insertEntity(repository, row) : await repository.save(row), current];
        };

        // the locks, the reads and the write share one transaction
        const [stored, current] = hasLocks ? await runInTransaction(manager, run) : await run(manager);
        const { value } = entity;
        // typeorm answers null for a nullable column an update left out
        const kept = Object.entries(current ?? {}).filter(([key]) => typeof record[key] === 'undefined');
        const output = Object.assign(entity, stored, Object.fromEntries(kept));

        output.value = current && typeof value === 'undefined' ?
            decodeAttributeValue(current.valueType, current.value) :
            value;

        // the filter column, which no read selects
        delete output.valueHash;
        decoded.add(output);

        return output;
    }

    /**
     * The stored row of an update. `save` of typeorm inserts a row it does
     * not find: a stale update of a row deleted meanwhile would add a key
     * past the count, so the row is read under the lock of the parent and a
     * missing one refused.
     */
    private async findStoredRow(
        repository: Repository<T>,
        id: string,
        lock: boolean,
    ): Promise<T & Record<string, any>> {
        const mode = resolveLockMode(lock ? 'no-key-update' : 'none', repository.manager.dataSource.options.type);
        const current = await repository.findOne({
            where: { id, kind: AttributeKind.CUSTOM } as FindOptionsWhere<T>,
            loadEagerRelations: false,
            ...(mode ? { lock: { mode } } : {}),
        });

        if (!current) {
            throw new EntityNotFoundError({ entity: this.options.entity });
        }

        return current;
    }
}
