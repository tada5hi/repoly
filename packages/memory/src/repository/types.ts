/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import type { ObjectLiteral } from 'repoly';
import type { MemoryEntityReference, MemoryStore } from '../store';

export type MemoryEntityRepositoryOptions<T extends ObjectLiteral = ObjectLiteral> = {
    /**
     * Property values a new row (`save`, `insert`, `seed`) is stored with unless
     * it names them, as the defaults of a table. A row of a database carries
     * every property: set a nullable one to `null` here.
     */
    defaults?: Partial<T>,
    /**
     * The properties of the primary key, which together identify a row. A single
     * one that is unset gets a random UUID on a new row; a new row that misses
     * a property of a composite key is refused. default: ['id']
     */
    primaryProperties?: (keyof T & string)[],
    /**
     * The properties a row stores. With it, the patch of `updateById` refuses
     * any other property, as a database repository does from its schema.
     * default: unknown, every property is taken
     */
    properties?: (keyof T & string)[],
    /** The property a lookup by name matches. default: 'name' */
    nameProperty?: keyof T & string,
    /**
     * The properties the `scope` of a lookup by name may hold. Any other one
     * throws a `TypeError`. default: []
     */
    scopeProperties?: (keyof T & string)[],
    /**
     * Whether a value can be one of the single primary property. A read by any
     * other string finds nothing, and a removal does nothing. A composite key
     * is not checked. default: `isUUID` of `repoly`
     */
    isId?: (value: string) => boolean,
    /**
     * The word for the entity in the message of a conflict, and its name in
     * the `store`, where it is required. default: 'entity'
     */
    entity?: string,
    /**
     * The properties of each unique key. Two rows conflict when all properties of a
     * key are equal. An unset (`null`, `undefined`) property is read in two ways:
     *
     * - `save`, `insert` and `seed` act as a SQL unique index: a key with an
     *   unset property never conflicts.
     * - `upsert` takes one of the keys in `by`, and inserts an entity that
     *   leaves a property of it unset, unless `defaults` has a value for it.
     * - `checkUniqueness` compares unset properties as equal and skips a key only
     *   when all of its properties are unset. It refuses a second row of one name
     *   without a scope, which the index lets through.
     */
    uniqueProperties?: (keyof T & string)[][],
    /**
     * Keep the rows in a store shared with other repositories: references are
     * enforced, one transaction covers all of them, and rows are locked. Two
     * repositories with the same `entity` share its rows, and have to name the
     * same keys and references. default: rows of its own
     */
    store?: MemoryStore,
    /**
     * The references to other entities of the `store`, enforced as foreign keys
     * without a cascade: a write that names no stored entity is refused, and so
     * is the removal of an entity that is still referred to. A reference with
     * an unset property is not checked. default: []
     */
    references?: MemoryEntityReference<T>[],
};

export type MemoryEntityRepositoryRelationsHandler<T extends ObjectLiteral = ObjectLiteral> = (
    data: Partial<T>,
) => void | Promise<void>;
