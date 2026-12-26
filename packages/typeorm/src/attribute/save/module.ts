/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import type {
    EntityManager,
    EntityMetadata,
    FindOptionsSelect,
    FindOptionsWhere,
    ObjectLiteral,
    Repository,
} from 'typeorm';
import { runInTransaction } from 'typeorm-extension';
import { bindRepository, hasPrimaryKey, saveEntity } from '../../repository/helpers';
import { preflightCustomAttributes, preflightNewCustomAttributes } from '../capacity/module';
import { hydrateAttributeStore } from '../read/module';
import {
    getAttributeCustomProperty,
    getAttributeParentColumn,
    getAttributeScopeProperties,
    splitAttributeStoreInput,
} from '../store/helpers';
import type { AttributeStore, AttributeStoreParent } from '../store/types';
import { isAttributeStoreChanged, writeAttributeStore } from '../write/module';
import type { AttributeStoreSaveOptions } from './types';

type ColumnMetadata = EntityMetadata['columns'][number];

/**
 * The parent of the rows of an entity. A scope property the entity does not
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
    const columns = getAttributeScopeProperties(store).map(([column]) => column);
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
 * The current timestamp of the database, as the column of an update date takes
 * it: the expression typeorm declares for it, with its precision. The one of
 * sqlite has whole seconds, which would set a date back that holds
 * milliseconds.
 */
function getTimestampExpression(repository: Repository<ObjectLiteral>, column: ColumnMetadata): string {
    const { type } = repository.manager.dataSource.options;

    return type === 'better-sqlite3' ?
        'strftime(\'%Y-%m-%d %H:%M:%f\', \'now\')' :
        column.onUpdate ?? 'CURRENT_TIMESTAMP';
}

/**
 * Make the write of an entity stamp its update date, also when no column of it
 * changed, by the clock of the database as every other write of the row. A
 * date of this process is stored in its own time zone, hours off in a column
 * without one. Typeorm writes a function as the expression it answers, in the
 * one UPDATE of the row, and sets the stored date on the entity after it.
 * Answers the function: a write of its own may leave it on the entity.
 */
function touch(repository: Repository<ObjectLiteral>, entity: Record<string, unknown>, column: ColumnMetadata): () => string {
    const stamp = () => getTimestampExpression(repository, column);

    entity[column.propertyName] = stamp;

    return stamp;
}

/**
 * Write an entity row and the keys of its store it carries in one
 * transaction: joined when one is open on the manager of the repository.
 * On a driver without row locks none is opened (better-sqlite3 shares one
 * connection, so a transaction would nest in whatever else runs on it): a
 * write runs in the one a repository opened there (`transaction`,
 * `saveMany`), a single write in none, where a refused row leaves the parent
 * stored. The bound of custom attributes is racy on that driver either way.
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
 * The scope properties of the entity are copied onto the rows the write stores;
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
    const customProperty = getAttributeCustomProperty(store);
    // an entity without an id, and one that is inserted, has no stored row to lock, count or compare
    const primaryColumn = getAttributeParentColumn(manager, store);
    const isStored = !insert && hasPrimaryKey(repository.metadata, entity);
    const { updateDateColumn } = repository.metadata;
    const updateDate = updateDateColumn?.propertyName;
    const untouched = updateDate && Object.getOwnPropertyDescriptor(entity, updateDate);
    let stamp: (() => string) | undefined;

    // refuses an invalid input before anything is written
    splitAttributeStoreInput(manager, store, input);

    if (!isStored && store.custom) {
        preflightNewCustomAttributes(store, input[customProperty]);
    }

    const run = async (transaction: EntityManager) => {
        const target = bindRepository(transaction, repository);

        if (isStored && store.custom) {
            await preflightCustomAttributes(transaction, store, primaryColumn.getEntityValue(entity), input[customProperty]);
        }

        // a write of the store alone changes no column, and typeorm would issue no UPDATE
        if (
            isStored &&
            updateDateColumn &&
            await isAttributeStoreChanged(transaction, store, await toParent(target, store, input), input, { replace })
        ) {
            stamp = touch(target, entity, updateDateColumn);
        }

        const saved = await write(target, entity);

        // the scope of what the caller set: typeorm answers null for a column an update left out
        const parent = await toParent(target, store, {
            ...input,
            [primaryColumn.propertyName]: primaryColumn.getEntityValue(saved),
        });

        await writeAttributeStore(transaction, store, parent, input, { replace });

        // a write of its own may not read the date back (`reload: false`, `update`, a copy)
        const unread = updateDate && stamp ?
            [entity, saved].filter((row: ObjectLiteral) => row[updateDate] === stamp) :
            [];

        if (updateDate && unread.length > 0) {
            const stored: ObjectLiteral = await target.findOneOrFail({
                where: { [primaryColumn.propertyName]: primaryColumn.getEntityValue(saved) } as FindOptionsWhere<T>,
                select: { [primaryColumn.propertyName]: true, [updateDate]: true } as FindOptionsSelect<T>,
                loadEagerRelations: false,
                withDeleted: true,
            });

            unread.forEach((row: ObjectLiteral) => {
                row[updateDate] = stored[updateDate];
            });
        }

        return saved;
    };

    let saved: T;

    try {
        saved = await runInTransaction(manager, run, { strict: false });
    } catch (e) {
        // the entity of a write that failed keeps the update date it came with
        if (stamp && updateDate) {
            if (untouched) {
                Object.defineProperty(entity, updateDate, untouched);
            } else {
                delete (entity as Record<string, unknown>)[updateDate];
            }
        }

        throw e;
    }

    await hydrateAttributeStore(manager, store, [saved], { custom: typeof input[customProperty] !== 'undefined' });

    return saved;
}
