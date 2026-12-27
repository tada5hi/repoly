/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import type { ObjectLiteral } from 'repoly';
import type { IMemoryRows } from '../rows';
import { OwnRows } from '../rows';
import type { MemoryEntityReference } from '../store';
import type { MemoryEntityRepositoryOptions } from './types';

/** The rows a repository works on: of its own, or the ones of its entity in the store. */
export function createRows<T extends ObjectLiteral>(options: MemoryEntityRepositoryOptions<T>): IMemoryRows<T> {
    const {
        store,
        entity,
        primaryProperties = ['id'],
        uniqueProperties = [],
        references = [],
        properties,
    } = options;

    if (!store) {
        if (references.length > 0) {
            throw new TypeError(`The references of the ${entity ?? 'entity'} require a store.`);
        }

        return new OwnRows<T>();
    }

    if (!entity) {
        throw new TypeError('A repository on a store requires the name of its entity.');
    }

    // every row would have the same key
    if (primaryProperties.length === 0) {
        throw new TypeError(`The ${entity} requires a primary property on a store.`);
    }

    // it would read as unset, and never be checked
    const unknown = references
        .flatMap((reference) => Object.keys(reference.properties))
        .find((property) => properties && !properties.includes(property) && !properties.includes(property.split('.')[0]!));

    if (typeof unknown !== 'undefined') {
        throw new TypeError(`A reference of the ${entity} names ${unknown}, which is no property of it.`);
    }

    return store.connect<T>({
        entity,
        primaryProperties,
        uniqueProperties,
        references: references as MemoryEntityReference[],
    });
}
