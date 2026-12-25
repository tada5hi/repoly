/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import {
    ATTRIBUTE_CUSTOM_KEYS_MAX_DEFAULT,
    ATTRIBUTE_NAMES_RESERVED,
    ATTRIBUTE_NAME_LENGTH_MAX,
    ATTRIBUTE_VALUE_LENGTH_MAX,
    EntityValidationError,
    decodeAttributeValue,
    encodeAttributeValue,
    isAttributeKeyValid,
    isAttributeValueValid,
} from 'repoly';
import { isObject } from 'smob';
import type { EntityManager, EntityMetadata, ObjectLiteral } from 'typeorm';
import { ATTRIBUTE_CUSTOM_PROPERTY_DEFAULT } from '../constants';
import type { AttributeRow } from '../entity/types';
import type {
    AttributeParentId,
    AttributeStore,
    AttributeStoreInput,
    AttributeStoreParent,
} from './types';

/** The properties of a row the store reads and writes: an entity without one is refused. */
const ATTRIBUTE_ROW_PROPERTIES: readonly (keyof AttributeRow)[] = ['id', 'name', 'kind', 'valueType', 'value', 'valueHash'];

/** The property of the parent its custom attributes are served as. */
export function getAttributeCustomProperty(store: Pick<AttributeStore, 'customProperty'>): string {
    return store.customProperty ?? ATTRIBUTE_CUSTOM_PROPERTY_DEFAULT;
}

export function getAttributeCustomKeysMax(store: Pick<AttributeStore, 'customKeysMax'>): number {
    return store.customKeysMax ?? ATTRIBUTE_CUSTOM_KEYS_MAX_DEFAULT;
}

/** The scope properties of a store as pairs of parent property and row property. */
export function getAttributeScopeProperties(store: Pick<AttributeStore, 'scopeProperties'>): [parent: string, row: string][] {
    const { scopeProperties = [] } = store;

    return Array.isArray(scopeProperties) ?
        (scopeProperties as readonly string[]).map((property) => [property, property]) :
        Object.entries(scopeProperties as Readonly<Record<string, string>>);
}

/**
 * The scope properties of a row of the parent, by row property. A property the
 * parent does not carry is stored as null.
 */
export function buildAttributeScope(
    store: Pick<AttributeStore, 'scopeProperties'>,
    parent: AttributeStoreParent,
): Record<string, unknown> {
    return Object.fromEntries(getAttributeScopeProperties(store).map(([from, to]) => [to, parent[from] ?? null]));
}

/**
 * The metadata of the entity the rows of a store belong to: the target of
 * the relation behind `foreignKey`. Refuses a parent the one column of
 * `foreignKey` can not name, and an entity of the rows without the columns
 * of one: every read and write through the store gets here, and every query
 * of a repository that has one.
 */
export function getAttributeParentMetadata(
    manager: EntityManager,
    store: Pick<AttributeStore, 'target' | 'foreignKey'>,
): EntityMetadata {
    const metadata = manager.dataSource.getMetadata(store.target);
    const missing = ATTRIBUTE_ROW_PROPERTIES.filter((property) => !metadata.findColumnWithPropertyName(property));

    if (missing.length > 0) {
        throw new TypeError(
            `The entity of an attribute store requires the properties of a row, ${metadata.name} lacks ${missing.join(', ')}.`,
        );
    }

    const column = metadata.findColumnWithPropertyName(store.foreignKey);
    const relation = column && metadata.manyToOneRelations.find(
        (candidate) => candidate.joinColumns.some((joinColumn) => joinColumn.databaseName === column.databaseName),
    );

    if (!relation) {
        throw new Error(`The attribute store column ${store.foreignKey} of ${metadata.name} references no entity.`);
    }

    const parent = relation.inverseEntityMetadata;

    if (parent.primaryColumns.length !== 1) {
        throw new TypeError(
            `The parent of an attribute store requires a single primary column, ${parent.name} has ${parent.primaryColumns.length}.`,
        );
    }

    return parent;
}

/** The single primary column of the parent. */
export function getAttributeParentColumn(
    manager: EntityManager,
    store: Pick<AttributeStore, 'target' | 'foreignKey'>,
): EntityMetadata['primaryColumns'][number] {
    return getAttributeParentMetadata(manager, store).primaryColumns[0]!;
}

/**
 * The id of a parent its rows are read and written by. Refuses a parent
 * without one: a condition on it could be dropped and match every row.
 */
export function getAttributeParentId(
    manager: EntityManager,
    store: Pick<AttributeStore, 'target' | 'foreignKey'>,
    parent: AttributeStoreParent,
): AttributeParentId {
    const column = getAttributeParentColumn(manager, store);
    const id = column.getEntityValue(parent);

    if (id === null || typeof id === 'undefined') {
        throw new TypeError(`The parent of the attribute rows carries no ${column.propertyName}.`);
    }

    return id;
}

/**
 * Whether a name can be one of an attribute. The ones that reach the
 * prototype of an object it is set on are none.
 */
export function isAttributeNameReserved(name: string): boolean {
    return ATTRIBUTE_NAMES_RESERVED.includes(name);
}

/** Whether a key of the parent is one of the properties of the store. */
export function isAttributePropertyKey(store: AttributeStore, parent: EntityMetadata, name: string): boolean {
    if (store.properties === 'all') {
        return name !== getAttributeCustomProperty(store) &&
            !parent.findColumnWithPropertyName(name) &&
            !parent.findRelationWithPropertyPath(name) &&
            !parent.findEmbeddedWithPropertyPath(name);
    }

    return !!store.properties && store.properties.includes(name);
}

/**
 * The own keys of an entity object the store owns: its properties and the
 * map of its custom attributes.
 */
export function pickAttributeStoreKeys(
    manager: EntityManager,
    store: AttributeStore,
    input: Record<string, any>,
): string[] {
    const parent = getAttributeParentMetadata(manager, store);
    const customProperty = getAttributeCustomProperty(store);

    return Object.keys(input).filter((name) => (name === customProperty ?
        !!store.custom :
        isAttributePropertyKey(store, parent, name)));
}

/**
 * `create` and `merge` of typeorm copy columns only: the keys of `data` the
 * store owns are carried onto `entity` here.
 */
export function carryAttributeStoreKeys<T extends ObjectLiteral>(
    manager: EntityManager,
    store: AttributeStore,
    entity: T,
    data: Partial<T>,
): T {
    for (const key of pickAttributeStoreKeys(manager, store, data)) {
        if (!isAttributeNameReserved(key)) {
            (entity as Record<string, unknown>)[key] = (data as Record<string, unknown>)[key];
        }
    }

    return entity;
}

/** Refuse a name no attribute row can have. */
export function assertAttributeNames(names: string[]): void {
    const invalid = names.find((name) => name.length === 0 || name.length > ATTRIBUTE_NAME_LENGTH_MAX);

    if (typeof invalid !== 'undefined') {
        throw new EntityValidationError(`The name of an attribute holds 1 to ${ATTRIBUTE_NAME_LENGTH_MAX} characters.`);
    }

    const reserved = names.find((name) => isAttributeNameReserved(name));

    if (typeof reserved !== 'undefined') {
        throw new EntityValidationError(`An attribute can not be named ${reserved}.`);
    }
}

/** Refuse a name no custom attribute can have, also one no filter could reach. */
export function assertAttributeCustomKey(key: string): void {
    assertAttributeNames([key]);

    if (!isAttributeKeyValid(key)) {
        throw new EntityValidationError(
            'The key of a custom attribute consists of dot-separated segments of letters, digits and _, with - and : inside a segment.',
        );
    }
}

/**
 * Refuse a value without an encoded text (a function), and one whose text is
 * longer than the store allows, unless it is the one of the stored row: a
 * bound lowered since does not keep the rest of a write from being stored.
 */
export function assertAttributeCustomValue(
    store: Pick<AttributeStore, 'customValueLengthMax'>,
    value: unknown,
    stored?: Pick<AttributeRow, 'value' | 'valueType'>,
): void {
    if (stored) {
        const encoded = encodeAttributeValue(value);
        // encoded again: the value of a row of another type (`legacy`) is the same, read and handed back
        const current = encodeAttributeValue(decodeAttributeValue(stored.valueType, stored.value));

        if (encoded.value === current.value && encoded.valueType === current.valueType) {
            return;
        }
    }

    const max = store.customValueLengthMax ?? ATTRIBUTE_VALUE_LENGTH_MAX;

    if (!isAttributeValueValid(value, max)) {
        throw new EntityValidationError(`The value of a custom attribute has to be stored as a text of at most ${max} characters.`);
    }
}

/**
 * The keys of a write the store owns, by the kind of row they are stored as.
 * Refuses what no row can hold: a name out of bounds, a map of custom
 * attributes that is no object, and a key in it that is invalid. A custom key
 * that is deleted (null) may have any form: a stored row with an invalid one
 * can be removed. The values are left to `assertAttributeCustomValue`, which
 * takes the stored row.
 */
export function splitAttributeStoreInput(
    manager: EntityManager,
    store: AttributeStore,
    input: Record<string, unknown>,
): AttributeStoreInput {
    const output: AttributeStoreInput = {};

    if (store.properties) {
        const metadata = getAttributeParentMetadata(manager, store);

        output.properties = Object.fromEntries(
            Object.entries(input).filter(([name]) => isAttributePropertyKey(store, metadata, name)),
        );

        assertAttributeNames(Object.keys(output.properties));
    }

    const customProperty = getAttributeCustomProperty(store);
    const custom = store.custom ? input[customProperty] : undefined;

    if (typeof custom !== 'undefined') {
        if (!isObject(custom)) {
            throw new EntityValidationError(`The ${customProperty} have to be an object of names and values.`);
        }

        for (const [key, value] of Object.entries(custom)) {
            if (value !== null && typeof value !== 'undefined') {
                assertAttributeCustomKey(key);
            }
        }

        output.custom = custom;
    }

    return output;
}
