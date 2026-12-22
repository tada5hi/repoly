/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import { AttributeKind } from '@repoly/core';
import type { EntityManager } from 'typeorm';
import { In, IsNull, Not } from 'typeorm';
import { assertAttributeCapacity } from '../capacity/module';
import type { AttributeStoreRow } from '../entity/types';
import { buildAttributeScope, splitAttributeStoreInput } from '../store/helpers';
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
    const where = { [store.foreignKey]: parent.id, kind };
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
        await assertAttributeCapacity(manager, store, parent.id, writes.filter((row) => !row.id).length, removals.length);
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
        [store.foreignKey]: parent.id,
        kind: AttributeKind.INTERNAL,
    });
    const removals = rows.filter((row) => isAttributeRowReplaced(row, properties, replace));

    if (removals.length > 0) {
        await repository.remove(removals);
    }
}

/**
 * Set the scope columns of every attribute row of the parent that holds
 * another value: the rows follow the parent, also the ones a write does not
 * name. Nothing is written when every row is current.
 */
export async function syncAttributeScope(
    manager: EntityManager,
    store: AttributeStore,
    parent: AttributeStoreParent,
): Promise<void> {
    const scope = buildAttributeScope(store, parent);
    const where: Record<string, unknown>[] = [];

    for (const [column, value] of Object.entries(scope)) {
        const base = { [store.foreignKey]: parent.id };

        // a comparison never matches a row holding null
        where.push(value === null ? { ...base, [column]: Not(IsNull()) } : { ...base, [column]: Not(value) });

        if (value !== null) {
            where.push({ ...base, [column]: IsNull() });
        }
    }

    if (where.length === 0) {
        return;
    }

    // read first, then update by id: an UPDATE over the condition locks the
    // rows it scans, on mysql also the ones of other parents
    const repository = manager.getRepository<AttributeStoreRow>(store.target);
    const rows = await repository.find({
        where,
        select: { id: true },
        loadEagerRelations: false,
    });

    if (rows.length > 0) {
        await repository.update({ id: In(rows.map((row) => row.id)) }, scope);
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
    const { properties, attributes } = splitAttributeStoreInput(manager, store, input);

    if (properties) {
        await writeKind(manager, store, parent, AttributeKind.INTERNAL, properties);

        if (options.replace) {
            await replaceProperties(manager, store, parent, properties, options.replace);
        }
    }

    if (attributes) {
        await writeKind(manager, store, parent, AttributeKind.CUSTOM, attributes);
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
    const { properties, attributes } = splitAttributeStoreInput(manager, store, input);
    const repository = manager.getRepository<AttributeStoreRow>(store.target);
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

    if (properties) {
        const rows = await findAttributeRows(repository, {
            [store.foreignKey]: parent.id,
            kind: AttributeKind.INTERNAL,
        });

        const isReplaced = rows.some((row) => isAttributeRowReplaced(row, properties, options.replace));

        if (isReplaced || isKindChanged(rows, properties)) {
            return true;
        }
    }

    if (attributes) {
        const names = Object.keys(attributes);
        const rows = names.length > 0 ?
            await findAttributeRows(repository, {
                [store.foreignKey]: parent.id,
                kind: AttributeKind.CUSTOM,
                name: In(names),
            }) :
            [];

        return isKindChanged(rows, attributes);
    }

    return false;
}
