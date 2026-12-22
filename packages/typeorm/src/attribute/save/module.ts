/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import type { EntityManager, ObjectLiteral, Repository } from 'typeorm';
import { hasPrimaryKey, saveEntity } from '../../repository/helpers';
import { runInTransaction } from '../../transaction/module';
import { assertNewAttributeCapacity, preflightCustomAttributes } from '../capacity/module';
import { hydrateAttributeStore } from '../read/module';
import {
    getAttributeParentColumn,
    getAttributeScopeColumns,
    getAttributesRelation,
    splitAttributeStoreInput,
} from '../store/helpers';
import type { AttributeStore, AttributeStoreParent } from '../store/types';
import { isAttributeStoreChanged, writeAttributeStore } from '../write/module';
import type { AttributeStoreSaveOptions } from './types';

/**
 * The parent of the rows of an entity. A scope column the entity does not
 * carry (a partial update, a default of the database) is read from its
 * stored row, so that the write does not clear it on the attribute rows.
 */
async function toParent(
    repository: Repository<ObjectLiteral>,
    store: AttributeStore,
    row: Record<string, any>,
): Promise<AttributeStoreParent> {
    const primaryColumn = getAttributeParentColumn(repository.manager, store);
    const id = primaryColumn.getEntityValue(row);
    const columns = getAttributeScopeColumns(store).map(([column]) => column);
    const isPartial = columns.some((column) => typeof row[column] === 'undefined');
    const stored = isPartial && id !== null && typeof id !== 'undefined' ?
        await repository.findOne({
            where: { [primaryColumn.propertyName]: id },
            select: Object.fromEntries([primaryColumn.propertyName, ...columns].map((column) => [column, true])),
            loadEagerRelations: false,
        }) :
        null;

    return {
        ...Object.fromEntries(columns.map((column) => [column, row[column] ?? stored?.[column]])),
        [primaryColumn.propertyName]: id,
    };
}

/**
 * Set the update date of an entity to a time later than the stored one,
 * also within one millisecond, in the type it holds.
 */
function touch(entity: Record<string, unknown>, property: string): void {
    const current = entity[property];
    const stored = current instanceof Date ? current.getTime() : Date.parse(String(current ?? ''));
    const now = Date.now();
    const next = new Date(Number.isNaN(stored) ? now : Math.max(now, stored + 1));

    entity[property] = typeof current === 'string' ? next.toISOString() : next;
}

/**
 * Write an entity row and the keys of its store it carries in one
 * transaction: joined when one is open on the manager of the repository,
 * none on a driver without row locks (better-sqlite3 shares one connection,
 * so a transaction would nest in whatever else runs on it; there a refused
 * row leaves the parent stored, and the bound of custom attributes is racy).
 *
 * A write that changes attribute rows only sets the update date of the
 * entity, so that the change is recorded like one of a column; a write that
 * changes no row does not. Afterwards the entity carries its stored
 * properties, and its custom attributes when the write named them.
 *
 * A write that names custom attributes of a stored entity locks its row
 * first (`lockAttributeParent`): in an open transaction, call it before any
 * read that takes no lock. An entity without an id, and one that is inserted
 * (`insert`), has no stored row: nothing is locked, and the custom attributes
 * of the input are counted before the write. `save` of an entity with an id
 * of its own that is not stored takes the path of an update and locks the
 * missing row, a gap lock on mysql that concurrent ones can deadlock on:
 * store a new entity with an id of its own through `insert`.
 *
 * The scope columns of the entity are copied onto the rows the write stores;
 * a row it does not name keeps the ones it has.
 *
 * Does not answer a unique violation with a conflict: call it through
 * `persist` of the repository.
 */
export async function saveWithAttributeStore<T extends ObjectLiteral>(
    repository: Repository<T>,
    store: AttributeStore,
    entity: T,
    options: AttributeStoreSaveOptions<T> = {},
): Promise<T> {
    const { manager } = repository;
    const {
        write = saveEntity,
        replace, 
        insert = false, 
    } = options;
    const input: Record<string, unknown> = { ...entity };
    const relation = getAttributesRelation(store);
    // an entity without an id, and one that is inserted, has no stored row to lock, count or compare
    const primaryColumn = getAttributeParentColumn(manager, store);
    const isStored = !insert && hasPrimaryKey(repository.metadata, entity);
    const updateDate = repository.metadata.updateDateColumn?.propertyName;
    const untouched = updateDate && Object.getOwnPropertyDescriptor(entity, updateDate);
    let isTouched = false;

    // refuses an invalid input before anything is written
    splitAttributeStoreInput(manager, store, input);

    if (!isStored && store.attributes) {
        assertNewAttributeCapacity(store, input[relation]);
    }

    const run = async (transaction: EntityManager) => {
        const target = transaction === manager ? repository : transaction.withRepository(repository);

        if (isStored && store.attributes) {
            await preflightCustomAttributes(transaction, store, primaryColumn.getEntityValue(entity), input[relation]);
        }

        // a write of the store alone changes no column, and typeorm would issue no UPDATE
        if (
            isStored &&
            updateDate &&
            await isAttributeStoreChanged(transaction, store, await toParent(target, store, input), input, { replace })
        ) {
            touch(entity, updateDate);
            isTouched = true;
        }

        const saved = await write(target, entity);

        // the scope of what the caller set: typeorm answers null for a column an update left out
        const parent = await toParent(target, store, {
            ...input,
            [primaryColumn.propertyName]: primaryColumn.getEntityValue(saved),
        });

        await writeAttributeStore(transaction, store, parent, input, { replace });

        return saved;
    };

    let saved: T;

    try {
        saved = await runInTransaction(manager, run);
    } catch (e) {
        // the entity of a write that failed keeps the update date it came with
        if (isTouched && updateDate) {
            if (untouched) {
                Object.defineProperty(entity, updateDate, untouched);
            } else {
                delete (entity as Record<string, unknown>)[updateDate];
            }
        }

        throw e;
    }

    await hydrateAttributeStore(manager, store, [saved], { attributes: typeof input[relation] !== 'undefined' });

    return saved;
}
