/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import type { EntityRepositoryLockMode } from '@repoly/core';
import type { DataSourceOptions } from 'typeorm';
import { In, IsNull } from 'typeorm';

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
 * Whether the condition names an id no row can have. Checked before the query,
 * every database answers the same: postgres refuses to parse a malformed uuid,
 * where sqlite and mysql compare and miss.
 */
export function hasUnmatchableId(where: Record<string, any>, isId: (value: string) => boolean): boolean {
    return typeof where.id === 'string' && !isId(where.id);
}

/**
 * The typeorm lock of a lock mode. With `no-key-update` writers still wait for
 * each other on postgres, while the insert of a row referencing the locked one
 * does not. Other databases have no such mode and lock the row fully.
 */
export function resolveLockMode(
    lock: EntityRepositoryLockMode,
    type: DataSourceOptions['type'],
): 'pessimistic_write' | 'for_no_key_update' | undefined {
    if (lock === 'none') {
        return undefined;
    }

    return lock === 'no-key-update' && type === 'postgres' ? 'for_no_key_update' : 'pessimistic_write';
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
