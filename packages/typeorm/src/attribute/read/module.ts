/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import { AttributeKind, decodeAttributeValue } from '@repoly/core';
import type { EntityManager, ObjectLiteral } from 'typeorm';
import { In } from 'typeorm';
import type { AttributeStoreRow } from '../entity/types';
import {
    getAttributeParentColumn,
    getAttributeParentMetadata,
    getAttributesProperty,
    isAttributeNameReserved,
    isAttributePropertyKey,
} from '../store/helpers';
import type { AttributeStore } from '../store/types';

/**
 * Load the store onto rows read outside of a query (a read by id or name,
 * the saved row): every property that is set, and the whole map of custom
 * attributes when asked for. A property that is not set is absent.
 */
export async function hydrateAttributeStore<T extends ObjectLiteral>(
    manager: EntityManager,
    store: AttributeStore,
    entities: T[],
    options: { attributes?: boolean } = {},
): Promise<void> {
    const hasProperties = store.properties === 'all' || (!!store.properties && store.properties.length > 0);
    const attributes = !!options.attributes && !!store.attributes;
    const column = getAttributeParentColumn(manager, store);
    // a projection may leave the id out: nothing to load for such a row
    const targets = entities.filter((entity) => {
        const id = column.getEntityValue(entity);

        return id !== null && typeof id !== 'undefined';
    });

    if (targets.length === 0 || (!attributes && !hasProperties)) {
        return;
    }

    const parent = getAttributeParentMetadata(manager, store);
    const rows = await manager.getRepository<AttributeStoreRow>(store.target).findBy({
        [store.foreignKey]: In(targets.map((entity) => column.getEntityValue(entity))),
        kind: In([
            ...(hasProperties ? [AttributeKind.INTERNAL] : []),
            ...(attributes ? [AttributeKind.CUSTOM] : []),
        ]),
    });

    const byParent = new Map<unknown, AttributeStoreRow[]>();

    for (const row of rows) {
        const parentId = (row as Record<string, unknown>)[store.foreignKey];

        byParent.set(parentId, [...(byParent.get(parentId) ?? []), row]);
    }

    for (const entity of targets) {
        const record = entity as Record<string, unknown>;
        const map: Record<string, unknown> = {};
        const set = new Set<string>();

        for (const row of byParent.get(column.getEntityValue(entity)) ?? []) {
            // set on an object, such a name would reach its prototype
            if (isAttributeNameReserved(row.name)) {
                continue;
            }

            const value = decodeAttributeValue(row.valueType, row.value);

            if (row.kind === AttributeKind.CUSTOM) {
                map[row.name] = value;
            } else if (isAttributePropertyKey(store, parent, row.name)) {
                record[row.name] = value;
                set.add(row.name);
            }
        }

        // a property that is not set is absent, also on an object a write cleared it on
        const properties = store.properties === 'all' ?
            Object.keys(record).filter((name) => isAttributePropertyKey(store, parent, name)) :
            store.properties ?? [];

        for (const name of properties) {
            if (!set.has(name)) {
                delete record[name];
            }
        }

        if (attributes) {
            record[getAttributesProperty(store)] = map;
        }
    }
}
