/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import type { ObjectLiteral } from '@repoly/core';

export type MemoryEntityRepositoryOptions<T extends ObjectLiteral = ObjectLiteral> = {
    /**
     * Column values a seeded row carries unless the seed names them. A row
     * loaded from a database carries every column, so a nullable column is
     * `null` rather than absent.
     */
    defaults?: Partial<T>,
    /** The column a lookup by name matches. default: 'name' */
    nameColumn?: keyof T & string,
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
