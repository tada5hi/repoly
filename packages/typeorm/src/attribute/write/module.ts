/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import { AttributeKind } from 'repoly';
import type { EntityManager } from 'typeorm';
import { In } from 'typeorm';
import { assertAttributeCapacity } from '../capacity/module';
import type { AttributeStoreRow } from '../entity/types';
import {
    assertAttributeCustomValue,
    buildAttributeScope,
    getAttributeParentId,
    splitAttributeStoreInput,
} from '../store/helpers';
import type { AttributeStore, AttributeStoreParent } from '../store/types';
import {
    encodeAttributeStoreColumns,
    findAttributeRows,
    isAttributeRowCurrent,
    isAttributeRowReplaced,
} from './helpers';
import type { AttributeStoreWriteOptions } from './types';

async function writeKind(
    manager: EntityManager,
    store: AttributeStore,
    parent: AttributeStoreParent,
    kind: `${AttributeKind}`,
    input: Record<string, unknown>,
): Promise<void> {
    const names = Object.keys(input).filter((name) => typeof input[name] !== 'undefined');

    if (names.length === 0) {
        return;
    }

    const repository = manager.getRepository<AttributeStoreRow>(store.target);
    const parentId = getAttributeParentId(manager, store, parent);
    const where = { [store.foreignKey]: parentId, kind };
    const scope = buildAttributeScope(store, parent);
    const existing = await findAttributeRows(repository, { ...where, name: In(names) });
    const byName = new Map(existing.map((row) => [row.name, row]));

    const removals: AttributeStoreRow[] = [];
    const writes: Partial<AttributeStoreRow>[] = [];

    for (const name of names) {
        const row = byName.get(name);
        const value = input[name];

        if (value === null) {
            if (row) {
                removals.push(row);
            }

            continue;
        }

        if (kind === AttributeKind.CUSTOM) {
            assertAttributeCustomValue(store, value, row);
        }

        const columns = encodeAttributeStoreColumns(store, name, value);

        if (row && isAttributeRowCurrent(row, columns, scope)) {
            continue;
        }

        writes.push({
            ...row,
            ...where,
            name,
            ...scope,
            ...columns,
        });
    }

    if (kind === AttributeKind.CUSTOM) {
        await assertAttributeCapacity(manager, store, parentId, writes.filter((row) => !row.id).length, removals.length);
    }

    // one after another: writes on one transaction never run in parallel
    if (removals.length > 0) {
        await repository.remove(removals);
    }

    if (writes.length > 0) {
        await repository.save(writes as AttributeStoreRow[]);
    }
}

async function replaceProperties(
    manager: EntityManager,
    store: AttributeStore,
    parent: AttributeStoreParent,
    properties: Record<string, unknown>,
    replace: AttributeStoreWriteOptions['replace'],
): Promise<void> {
    const repository = manager.getRepository<AttributeStoreRow>(store.target);
    const rows = await repository.findBy({
        [store.foreignKey]: getAttributeParentId(manager, store, parent),
        kind: AttributeKind.INTERNAL,
    });
    const removals = rows.filter((row) => isAttributeRowReplaced(row, properties, replace));

    if (removals.length > 0) {
        await repository.remove(removals);
    }
}

/**
 * Write the keys of an entity write the store owns: a property and a key of
 * the custom attributes holding `null` deletes its row, `undefined` leaves
 * it, any other value sets it. Keys the input does not carry are left alone,
 * unless `replace` deletes the internal rows among them.
 *
 * Runs on the manager as it is: call it in a transaction, after
 * `lockAttributeParent` when the input carries custom attributes.
 */
export async function writeAttributeStore(
    manager: EntityManager,
    store: AttributeStore,
    parent: AttributeStoreParent,
    input: Record<string, unknown>,
    options: AttributeStoreWriteOptions = {},
): Promise<void> {
    const { properties, custom } = splitAttributeStoreInput(manager, store, input);

    // first, a refused custom value leaves the properties unwritten without a transaction too
    if (custom) {
        await writeKind(manager, store, parent, AttributeKind.CUSTOM, custom);
    }

    if (!properties) {
        return;
    }

    await writeKind(manager, store, parent, AttributeKind.INTERNAL, properties);

    if (options.replace) {
        await replaceProperties(manager, store, parent, properties, options.replace);
    }
}

/** Whether writing the input would add, change or delete a stored row. */
export async function isAttributeStoreChanged(
    manager: EntityManager,
    store: AttributeStore,
    parent: AttributeStoreParent,
    input: Record<string, unknown>,
    options: AttributeStoreWriteOptions = {},
): Promise<boolean> {
    const { properties, custom } = splitAttributeStoreInput(manager, store, input);
    const repository = manager.getRepository<AttributeStoreRow>(store.target);
    const parentId = getAttributeParentId(manager, store, parent);
    const scope = buildAttributeScope(store, parent);

    const isKindChanged = (rows: AttributeStoreRow[], values: Record<string, unknown>) => {
        const byName = new Map(rows.map((row) => [row.name, row]));

        return Object.keys(values).some((name) => {
            const value = values[name];
            const row = byName.get(name);

            if (typeof value === 'undefined') {
                return false;
            }

            if (value === null) {
                return !!row;
            }

            return !row || !isAttributeRowCurrent(row, encodeAttributeStoreColumns(store, name, value), scope);
        });
    };

    // first, a changed property does not answer for an invalid custom value
    if (custom) {
        const names = Object.keys(custom);
        const rows = names.length > 0 ?
            await findAttributeRows(repository, {
                [store.foreignKey]: parentId,
                kind: AttributeKind.CUSTOM,
                name: In(names),
            }) :
            [];
        const byName = new Map(rows.map((row) => [row.name, row]));

        for (const name of names) {
            if (custom[name] !== null && typeof custom[name] !== 'undefined') {
                assertAttributeCustomValue(store, custom[name], byName.get(name));
            }
        }

        if (isKindChanged(rows, custom)) {
            return true;
        }
    }

    if (properties) {
        const rows = await findAttributeRows(repository, {
            [store.foreignKey]: parentId,
            kind: AttributeKind.INTERNAL,
        });

        const isReplaced = rows.some((row) => isAttributeRowReplaced(row, properties, options.replace));

        if (isReplaced || isKindChanged(rows, properties)) {
            return true;
        }
    }

    return false;
}
