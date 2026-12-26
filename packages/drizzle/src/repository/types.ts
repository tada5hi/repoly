/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import type { EntityRepositoryLockMode } from 'repoly';
import type { AnyRelations } from 'drizzle-orm';
import type { PgAsyncDatabase } from 'drizzle-orm/pg-core';

/** A drizzle postgres database, or an open transaction of one, with the relations the tables are registered in. */
export type DrizzleDatabase = PgAsyncDatabase<any, AnyRelations>;

export type DrizzleEntityRepositoryOptions = {
    /** The key of the table in the relations of the database (`db.query.<table>`). */
    table: string,
    /** The word for the entity in the message of a conflict. */
    entity: string,
    /**
     * The property a lookup by name matches. `false`: the entity has no name.
     * default: 'name', or `false` when the table has no such column
     */
    nameProperty?: string | false,
    /** The properties the `scope` of a lookup by name may hold. Any other one throws. default: [] */
    scopeProperties?: string[],
    /**
     * Whether a value can be one of the single primary property. A lookup by any
     * other one answers null before the query.
     * default: `isUUID` of `repoly`
     */
    isId?: (value: string) => boolean,
    /** Lock taken by single-row reads. Set by `transaction`, do not pass it yourself. default: 'none' */
    lock?: EntityRepositoryLockMode,
};

/** What the repository reads from the table definition, every column as its property name. */
export type TableDescription = {
    /** The columns of the primary key. */
    primaryProperties: string[],
    /** The columns of each unique constraint and unique index. */
    uniqueProperties: string[][],
    /** The to-one relations whose foreign key is on the table. */
    references: TableReference[],
};

export type TableReference = {
    /** The property of the relation. */
    relation: string,
    /** The key of the table referred to. */
    target: string,
    /** Property of the table to the property of the target it refers to. */
    properties: [source: string, target: string][],
};

/** What a write that postgres refused broke, as far as its error says. */
export type DriverError = {
    /** The SQLSTATE. */
    code: string,
    table?: string,
    column?: string,
    constraint?: string,
};
