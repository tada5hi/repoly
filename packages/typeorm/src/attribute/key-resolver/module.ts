/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import type { KeyValueSourceOptions } from '@rapiq/adapter-kit';
import type { TypeormKeyResolver } from '@rapiq/adapter-typeorm';
import { TypeormKeyTableResolver } from '@rapiq/adapter-typeorm';
import type { KeyResolverMap } from '@rapiq/core';
import { defineKeyResolvers, eq } from '@rapiq/core';
import { AttributeKind, decodeAttributeValue } from '@repoly/core';
import type { AttributeStoreRow } from '../entity/types';
import { getAttributesProperty } from '../store/helpers';
import type { AttributeStore } from '../store/types';
import { encodeAttributeFilterOperand } from './helpers';
import type { AttributeKeyResolverInput } from './types';

function decode(row: AttributeStoreRow): unknown {
    return decodeAttributeValue(row.valueType, row.value);
}

/**
 * The key-value sources that serve a store on the schema of its parent:
 * each property as a flat field, the custom rows as a map under the
 * `attributesProperty` of the store (`attributes.*`). A store of `properties: 'all'` serves the
 * `keys` named. Independent of the backend, so that an in-memory adapter
 * serves the keys like the SQL read.
 */
export function buildAttributeKeySources(
    store: AttributeStore,
    keys?: readonly string[],
): KeyValueSourceOptions<AttributeStoreRow>[] {
    const sources: KeyValueSourceOptions<AttributeStoreRow>[] = [];
    const properties = store.properties === 'all' ? keys : store.properties;

    if (properties && properties.length > 0) {
        sources.push({
            keys: [...properties],
            condition: eq('kind', AttributeKind.INTERNAL),
            filterColumn: 'valueHash',
            decode,
            encode: encodeAttributeFilterOperand,
        });
    }

    if (store.attributes) {
        sources.push({
            prefix: getAttributesProperty(store),
            condition: eq('kind', AttributeKind.CUSTOM),
            filterColumn: 'valueHash',
            decode,
            encode: encodeAttributeFilterOperand,
        });
    }

    return sources;
}

/** The key resolvers that serve a store on the schema of its parent. */
export function buildAttributeKeyResolvers(store: AttributeStore, keys?: readonly string[]): TypeormKeyResolver[] {
    return buildAttributeKeySources(store, keys).map((source) => new TypeormKeyTableResolver<AttributeStoreRow>({
        ...source,
        target: store.target,
        foreignKey: store.foreignKey,
    }));
}

/**
 * The key resolvers of every schema a store serves, by the name of the
 * schema: what `query.keyResolvers` of a repository takes. Hand every
 * repository the whole map: a resolver serves the records of its schema at
 * the root of a query and through each relation that reaches them.
 */
export function defineAttributeKeyResolvers(
    stores: Record<string, AttributeKeyResolverInput>,
): KeyResolverMap<TypeormKeyResolver> {
    return defineKeyResolvers(Object.fromEntries(Object.entries(stores).map(([name, input]) => {
        const { store, keys } = 'store' in input ? input : { store: input, keys: undefined };

        return [name, buildAttributeKeyResolvers(store, keys)];
    })));
}
