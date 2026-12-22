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
import { createAttributeCapacityError, lockAttributeParent } from '../capacity/module';
import { encodeAttributeColumns } from '../columns/helpers';
import type { AttributeRow } from '../entity/types';
import { getAttributeCustomKeysMax } from '../store/helpers';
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
 * A write locks the parent row first and counts its custom rows under that
 * lock, in a transaction of its own or the one that is open (on
 * better-sqlite3 in none, the bound is racy there). `save` of a row with an
 * id updates it and refuses one that is not stored any more
 * (`EntityNotFoundError`); `insert` stores a row with an id of its own.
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
        const { foreignKey } = this.options;
        const hasLocks = isRowLockSupported(manager.dataSource);
        const parentId = (entity as Record<string, any>)[foreignKey];
        const row: T = {
            ...entity,
            ...encodeAttributeColumns(entity.value),
            kind: AttributeKind.CUSTOM,
        };

        const run = async (transaction: EntityManager): Promise<T> => {
            const repository: Repository<T> = transaction === manager ?
                this.repository :
                transaction.withRepository(this.repository);

            if (parentId) {
                // the first read of the transaction
                await lockAttributeParent(transaction, { target: repository.target, foreignKey }, parentId);
            }

            if (isInsert || !entity.id || await this.isMoved(repository, entity.id, parentId, hasLocks)) {
                const max = getAttributeCustomKeysMax(this.options);
                const count = await repository.countBy({
                    [foreignKey]: parentId,
                    kind: AttributeKind.CUSTOM,
                } as FindOptionsWhere<T>);

                if (count >= max) {
                    throw createAttributeCapacityError(max);
                }
            }

            return isInsert ? insertEntity(repository, row) : repository.save(row);
        };

        // the lock, the reads and the write share one transaction
        const stored = hasLocks ? await runInTransaction(manager, run) : await run(manager);
        const output = Object.assign(entity, stored, { value: entity.value });

        // the filter column, which no read selects
        delete output.valueHash;
        decoded.add(output);

        return output;
    }

    /**
     * Whether the stored row of an update belongs to another parent, so that
     * the update adds a row to this one. `save` of typeorm inserts a row it
     * does not find: a stale update of a row deleted meanwhile would add a
     * key past the count, so the row is read under the lock of the parent
     * and a missing one refused.
     */
    private async isMoved(repository: Repository<T>, id: string, parentId: unknown, lock: boolean): Promise<boolean> {
        const mode = resolveLockMode(lock ? 'no-key-update' : 'none', repository.manager.dataSource.options.type);
        const current = await repository.findOne({
            where: { id, kind: AttributeKind.CUSTOM } as FindOptionsWhere<T>,
            loadEagerRelations: false,
            ...(mode ? { lock: { mode } } : {}),
        });

        if (!current) {
            throw new EntityNotFoundError({ entity: this.options.entity });
        }

        return (current as Record<string, any>)[this.options.foreignKey] !== parentId;
    }
}
