/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import type { ObjectLiteral } from '@repoly/core';

export type MemoryEntityRepositoryOptions<T extends ObjectLiteral = ObjectLiteral> = {
    /**
     * Column values a new row (`save`, `insert`, `seed`) is stored with unless
     * it names them, as the defaults of a table. A row of a database carries
     * every column: set a nullable one to `null` here.
     */
    defaults?: Partial<T>,
    /** The column a lookup by name matches. default: 'name' */
    nameColumn?: keyof T & string,
    /**
     * The columns the `scope` of a lookup by name may hold. Any other one
     * throws a `TypeError`. default: []
     */
    scopeColumns?: (keyof T & string)[],
    /**
     * Whether a value can be an id of the entity. A read by any other string
     * finds nothing, and a removal does nothing. default: `isUUID` of
     * `@repoly/core`
     */
    isId?: (value: string) => boolean,
    /** The word for the entity in the message of a conflict. default: 'entity' */
    entity?: string,
    /**
     * The columns of each unique key. Two rows conflict when all columns of a
     * key are equal. An unset (`null`, `undefined`) column is read in two ways:
     *
     * - `save`, `insert` and `seed` act as a SQL unique index: a key with an
     *   unset column never conflicts.
     * - `checkUniqueness` compares unset columns as equal and skips a key only
     *   when all of its columns are unset. It refuses a second row of one name
     *   without a scope, which the index lets through.
     */
    uniqueKeys?: (keyof T & string)[][],
};

export type MemoryEntityRepositoryJoinColumnsHandler<T extends ObjectLiteral = ObjectLiteral> = (
    data: Partial<T>,
) => void | Promise<void>;
