/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import type { EntityTarget } from 'typeorm';

/**
 * The side table holding the attribute rows of an entity (its parent), and
 * what the parent exposes from it: internal rows as `properties` of the
 * parent, custom rows as its `attributes` map.
 *
 * A name is compared as the database compares the `name` column: under the
 * default collation of mysql without regard to case, so writing `department`
 * where `Department` is stored ends in a conflict there.
 */
export type AttributeStore = {
    /**
     * The entity of the rows. It has a column for each property of
     * `AttributeRow`, under any database name, and the one of `foreignKey`.
     */
    target: EntityTarget<any>,
    /**
     * The property of a row that names its parent. The row entity declares a
     * many-to-one relation to the parent over it. The parent has a single
     * primary property, of any name.
     */
    foreignKey: string,
    /**
     * The internal rows served as properties of the parent. `'all'`: every
     * internal row is one, and every key of a write that is no column or
     * relation of the parent. default: none
     */
    properties?: readonly string[] | 'all',
    /** Whether the custom rows are served as a map of the parent. default: false */
    custom?: boolean,
    /**
     * The property of the parent that holds this map. default: `'attributes'`
     */
    customProperty?: string,
    /**
     * Names stored without a `valueHash`: a secret is never filtered on, and
     * its hash would answer a guess offline. default: none
     */
    unhashed?: readonly string[],
    /**
     * Properties copied from the parent onto each row a write stores: the names
     * of properties both have, or a map of parent property to row property. A row a
     * write does not name keeps the values it has: a consumer whose parent
     * can change such a property rewrites its rows itself. The attribute
     * repository fills them from the parent. default: none
     */
    scopeProperties?: readonly string[] | Readonly<Record<string, string>>,
    /**
     * A parent holds at most this many custom rows.
     * default: `ATTRIBUTE_CUSTOM_KEYS_MAX_DEFAULT` of `repoly`
     */
    customKeysMax?: number,
    /**
     * The encoded text of a custom value is at most this long.
     * default: `ATTRIBUTE_VALUE_LENGTH_MAX` of `repoly`
     */
    customValueLengthMax?: number,
};

/** The value of the single primary property of a parent. */
export type AttributeParentId = string | number;

/**
 * The parent of attribute rows by its property names: its primary property and
 * the ones the scope properties of the store copy.
 */
export type AttributeStoreParent = Record<string, unknown>;

/** The keys of a write a store owns, by the kind of row they are stored as. */
export type AttributeStoreInput = {
    properties?: Record<string, unknown>,
    custom?: Record<string, unknown>,
};
