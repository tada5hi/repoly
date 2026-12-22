/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import type { Repository } from 'typeorm';
import { encodeAttributeColumns } from '../columns/helpers';
import type { AttributeColumns } from '../columns/types';
import type { AttributeStoreRow } from '../entity/types';
import type { AttributeStore } from '../store/types';
import type { AttributeStoreWriteOptions } from './types';

export function encodeAttributeStoreColumns(store: AttributeStore, name: string, value: unknown): AttributeColumns {
    return encodeAttributeColumns(value, { hashed: !store.unhashed?.includes(name) });
}

/**
 * The rows matching `where`, with the `valueHash` no read selects, so that
 * `isAttributeRowCurrent` can compare it.
 */
export function findAttributeRows(
    repository: Repository<AttributeStoreRow>,
    where: Record<string, unknown>,
): Promise<AttributeStoreRow[]> {
    return repository.find({
        where,
        select: Object.fromEntries(repository.metadata.columns.map((column) => [column.propertyName, true])),
        loadEagerRelations: false,
    });
}

/**
 * Whether a stored row already holds the columns a write would store. The
 * hash counts too, so a row written without one gets it on its next write,
 * also when its value is unchanged.
 */
export function isAttributeRowCurrent(
    row: AttributeStoreRow,
    columns: AttributeColumns,
    scope: Record<string, unknown>,
): boolean {
    return row.valueType === columns.valueType &&
        row.value === columns.value &&
        (row.valueHash ?? null) === columns.valueHash &&
        Object.entries(scope).every(([column, value]) => ((row as Record<string, unknown>)[column] ?? null) === value);
}

/** Whether `replace` deletes a stored internal row a write of `properties` leaves out. */
export function isAttributeRowReplaced(
    row: AttributeStoreRow,
    properties: Record<string, unknown>,
    replace: AttributeStoreWriteOptions['replace'],
): boolean {
    if (!replace) {
        return false;
    }

    const value = properties[row.name];

    if (typeof value !== 'undefined' && value !== null) {
        return false;
    }

    return replace === true || replace(row.name);
}
