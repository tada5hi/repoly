/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import { ATTRIBUTE_CUSTOM_KEYS_MAX_DEFAULT, EntityValidationError } from '@repoly/core';
import { isObject } from 'smob';
import type { EntityManager, EntityMetadata, ObjectLiteral } from 'typeorm';
import { ATTRIBUTES_PROPERTY, ATTRIBUTE_NAMES_RESERVED, ATTRIBUTE_NAME_LENGTH_MAX } from '../constants';
import type {
    AttributeParentId,
    AttributeStore,
    AttributeStoreInput,
    AttributeStoreParent,
} from './types';

/** The property of the parent its custom attributes are served as. */
export function getAttributesProperty(store: Pick<AttributeStore, 'attributesProperty'>): string {
    return store.attributesProperty ?? ATTRIBUTES_PROPERTY;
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
 * `foreignKey` can not name: every read and write through the store gets
 * here, and every query of a repository that has one.
 */
export function getAttributeParentMetadata(
    manager: EntityManager,
    store: Pick<AttributeStore, 'target' | 'foreignKey'>,
): EntityMetadata {
    const metadata = manager.dataSource.getMetadata(store.target);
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
        return name !== getAttributesProperty(store) &&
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
    const attributesProperty = getAttributesProperty(store);

    return Object.keys(input).filter((name) => (name === attributesProperty ?
        !!store.attributes :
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

/**
 * The keys of a write the store owns, by the kind of row they are stored as.
 * Refuses what no row can hold: a name out of bounds, and a map of custom
 * attributes that is no object.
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

    const attributesProperty = getAttributesProperty(store);
    const attributes = store.attributes ? input[attributesProperty] : undefined;

    if (typeof attributes !== 'undefined') {
        if (!isObject(attributes)) {
            throw new EntityValidationError(`The ${attributesProperty} have to be an object of names and values.`);
        }

        assertAttributeNames(Object.keys(attributes));

        output.attributes = attributes;
    }

    return output;
}
