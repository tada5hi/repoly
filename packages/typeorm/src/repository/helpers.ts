/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import type { EntityRepositoryLockMode } from '@repoly/core';
import type { DataSourceOptions, ObjectLiteral, Repository } from 'typeorm';
import { In, IsNull } from 'typeorm';
import { isPostgresFamily } from '../transaction/helpers';

/** Translate a condition of the repository contract: null is IS NULL, an array is IN. */
export function translateWhereConditions(where: Record<string, any>): Record<string, any> {
    return Object.fromEntries(Object.entries(where).map(([key, value]) => {
        if (value === null) {
            return [key, IsNull()];
        }

        return [key, Array.isArray(value) ? In(value) : value];
    }));
}

/**
 * Whether the condition names an id no row can have, or a list of such ids only. Checked before the query,
 * every database answers the same: postgres refuses to parse a malformed uuid,
 * where sqlite and mysql compare and miss.
 */
export function hasUnmatchableId(where: Record<string, any>, isId: (value: string) => boolean): boolean {
    const { id } = where;

    if (Array.isArray(id)) {
        return id.every((value) => hasUnmatchableId({ id: value }, isId));
    }

    return typeof id === 'string' && !isId(id);
}

/**
 * Translate a condition for the entity: the ids no row can have are dropped
 * from a list. Undefined when the condition matches nothing.
 */
export function resolveWhereConditions(
    where: Record<string, any>,
    isId: (value: string) => boolean,
): Record<string, any> | undefined {
    if (hasUnmatchableId(where, isId)) {
        return undefined;
    }

    return translateWhereConditions(Array.isArray(where.id) ?
        { ...where, id: where.id.filter((value) => !hasUnmatchableId({ id: value }, isId)) } :
        where);
}

/**
 * The typeorm lock of a lock mode. With `no-key-update` writers still wait for
 * each other on the postgres family, while the insert of a row referencing the locked one
 * does not. Other databases have no such mode and lock the row fully.
 */
export function resolveLockMode(
    lock: EntityRepositoryLockMode,
    type: DataSourceOptions['type'],
): 'pessimistic_write' | 'for_no_key_update' | undefined {
    if (lock === 'none') {
        return undefined;
    }

    return lock === 'no-key-update' && isPostgresFamily(type) ? 'for_no_key_update' : 'pessimistic_write';
}

/**
 * The number of required parameters of a constructor. A class that declares
 * none has a `length` of 0 and takes the parameters of the one it extends.
 */
export function countConstructorParameters(input: abstract new (...args: any[]) => unknown): number {
    let current = input;

    while (current.length === 0 && current !== Function.prototype) {
        current = Object.getPrototypeOf(current);
    }

    return current.length;
}

/**
 * Insert an entity and set what `Repository.save` would: it answers null for
 * a nullable column without a value, `Repository.insert` does not.
 */
export async function insertEntity<T extends ObjectLiteral>(repository: Repository<T>, entity: T): Promise<T> {
    await repository.insert(entity as Parameters<Repository<T>['insert']>[0]);

    for (const column of repository.metadata.columns) {
        if (
            column.isNullable &&
            !column.isVirtual &&
            typeof column.default === 'undefined' &&
            typeof column.getEntityValue(entity) === 'undefined'
        ) {
            column.setEntityValue(entity, null);
        }
    }

    return entity;
}
