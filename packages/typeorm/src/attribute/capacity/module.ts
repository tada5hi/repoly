/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import { AttributeKind, EntityValidationError } from 'repoly';
import { isObject } from 'smob';
import type { EntityManager, ObjectLiteral } from 'typeorm';
import { In } from 'typeorm';
import { isRowLockSupported } from 'typeorm-extension';
import { resolveLockMode } from '../../repository/helpers';
import {
    assertAttributeCustomValue,
    getAttributeCustomKeysMax,
    getAttributeParentColumn,
    getAttributeParentMetadata,
    getAttributeScopeProperties,
} from '../store/helpers';
import type { AttributeParentId, AttributeStore, AttributeStoreParent } from '../store/types';

/**
 * Lock the parent row of an attribute write before its custom attributes are
 * counted: on postgres and mysql concurrent writers then count one after
 * another. A recount after the write would not see a concurrent insert under
 * READ COMMITTED or REPEATABLE READ. Call it in a transaction.
 *
 * It has to be the first read of the transaction: on mysql (REPEATABLE READ)
 * the count is a consistent read whose snapshot starts at the first read
 * that takes no lock, so a plain read before the lock would count from a
 * snapshot older than the lock. A locking count is no way out: postgres
 * refuses to lock an aggregate.
 *
 * A driver without row locks (better-sqlite3) takes none, and the writer
 * opens no transaction of its own there. Where a repository opened one
 * (`transaction`, `saveMany`), its statements run in that one, which is open
 * on the shared connection, joined by parallel writers, and locks no row. Either
 * way the driver serializes statements, not the count and the insert, so two
 * writers can both insert at the bound.
 */
export async function lockAttributeParent(
    manager: EntityManager,
    store: Pick<AttributeStore, 'target' | 'foreignKey'>,
    parentId: AttributeParentId,
): Promise<void> {
    if (isRowLockSupported(manager.dataSource)) {
        await readAttributeParent(manager, store, parentId);
    }
}

/**
 * Lock the parent row as `lockAttributeParent` does, and answer its primary
 * column and the scope properties of the store, or undefined when it is not stored. A
 * locking read answers what is committed, also on mysql after a plain read
 * of the transaction.
 */
export async function readAttributeParent(
    manager: EntityManager,
    store: Pick<AttributeStore, 'target' | 'foreignKey' | 'scopeProperties'>,
    parentId: AttributeParentId,
): Promise<AttributeStoreParent | undefined> {
    const parent = getAttributeParentMetadata(manager, store);
    const { propertyName } = getAttributeParentColumn(manager, store);
    const mode = isRowLockSupported(manager.dataSource) ?
        resolveLockMode('write-non-key', manager.dataSource.options.type) :
        undefined;
    const qb = manager.createQueryBuilder<ObjectLiteral>(parent.target, 'parent')
        .select([
            propertyName,
            ...getAttributeScopeProperties(store).map(([column]) => column),
        ].map((column) => `parent.${column}`))
        .where(`parent.${propertyName} = :parentId`, { parentId });

    if (mode) {
        qb.setLock(mode);
    }

    const row = await qb.getOne();

    return row ? { ...row } : undefined;
}

export function createAttributeCapacityError(max: number): EntityValidationError {
    return new EntityValidationError(`An entity holds at most ${max} custom attributes.`);
}

/**
 * Refuse a write that leaves a parent with more custom attributes than its
 * store allows. Counts under the lock of `lockAttributeParent`.
 */
export async function assertAttributeCapacity(
    manager: EntityManager,
    store: AttributeStore,
    parentId: AttributeParentId,
    added: number,
    removed: number = 0,
): Promise<void> {
    if (added === 0) {
        return;
    }

    const max = getAttributeCustomKeysMax(store);
    const count = await manager.getRepository(store.target).countBy({
        [store.foreignKey]: parentId,
        kind: AttributeKind.CUSTOM,
    });

    if (count - removed + added > max) {
        throw createAttributeCapacityError(max);
    }
}

/**
 * The check of the values and the capacity of the custom attributes of an
 * entity that is not stored yet, ahead of its write: it holds no row, so the
 * keys of the input are all there is to count, without a lock.
 */
export function preflightNewCustomAttributes(store: AttributeStore, input: unknown): void {
    const max = getAttributeCustomKeysMax(store);
    const added = isObject(input) ?
        Object.values(input).filter((value) => value !== null && typeof value !== 'undefined') :
        [];

    added.forEach((value) => assertAttributeCustomValue(store, value));

    if (added.length > max) {
        throw createAttributeCapacityError(max);
    }
}

/**
 * The check of the values and the capacity of a write of custom attributes,
 * ahead of the save of the parent: a single write on better-sqlite3 runs in
 * no transaction (a repository opens one there for `transaction` and
 * `saveMany` only), and a refusal after the save would leave the changes of
 * the parent stored.
 */
export async function preflightCustomAttributes(
    manager: EntityManager,
    store: AttributeStore,
    parentId: AttributeParentId,
    input: unknown,
): Promise<void> {
    if (!isObject(input)) {
        return;
    }

    const names = Object.keys(input).filter((name) => typeof input[name] !== 'undefined');

    if (names.length === 0) {
        return;
    }

    // the first read of the transaction of the write
    await lockAttributeParent(manager, store, parentId);

    const existing = await manager.getRepository(store.target).findBy({
        [store.foreignKey]: parentId,
        kind: AttributeKind.CUSTOM,
        name: In(names),
    });
    const stored = new Map(existing.map((row) => [row.name, row]));

    for (const name of names) {
        if (input[name] !== null) {
            assertAttributeCustomValue(store, input[name], stored.get(name));
        }
    }

    await assertAttributeCapacity(
        manager,
        store,
        parentId,
        names.filter((name) => input[name] !== null && !stored.has(name)).length,
        names.filter((name) => input[name] === null && stored.has(name)).length,
    );
}
