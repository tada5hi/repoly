/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import type { Datamodel } from '@rapiq/adapter-drizzle';
import type { ObjectLiteral } from 'repoly';
import type { AnyRelations } from 'drizzle-orm';
import {
    entityKind,
    getColumns,
    is,
    isSQLWrapper,
} from 'drizzle-orm';
import type { PgColumn } from 'drizzle-orm/pg-core';
import { PgTable, getTableConfig } from 'drizzle-orm/pg-core';
import type { TableDescription, TableReference } from './types';

const UNIQUE_VIOLATION_CODE = '23505';

const FOREIGN_KEY_VIOLATION_CODE = '23503';

export function isUnset(value: unknown): value is null | undefined {
    return value === null || typeof value === 'undefined';
}

export function getTable(relations: AnyRelations, name: string): PgTable {
    const table = relations[name]?.table;

    if (!is(table, PgTable)) {
        throw new TypeError(`The relations of the database have no table ${name}.`);
    }

    return table;
}

export function getTableColumns(table: PgTable): Record<string, PgColumn> {
    return getColumns(table) as Record<string, PgColumn>;
}

/** The property names of columns. Constraints hold copies of a column, only the name is shared. */
function toProperties(table: PgTable, columns: { name?: string }[]): string[] {
    const entries = Object.entries(getTableColumns(table));

    return columns.map(({ name }) => {
        const entry = entries.find(([, column]) => column.name === name);

        if (!entry) {
            throw new TypeError(`The table ${getTableConfig(table).name} has no column ${name}.`);
        }

        return entry[0];
    });
}

function getPrimaryProperties(table: PgTable): string[] {
    const { columns, primaryKeys } = getTableConfig(table);

    return toProperties(table, primaryKeys[0]?.columns ?? columns.filter((column) => column.primary));
}

function isSameKey(a: string[], b: string[]): boolean {
    return [...a].sort().join() === [...b].sort().join();
}

/** An index on an expression or on a part of the rows is no key of the entity: the write alone checks it. */
function getUniqueProperties(table: PgTable): string[][] {
    const {
        columns, 
        indexes, 
        uniqueConstraints, 
    } = getTableConfig(table);

    return [
        ...columns.filter((column) => column.isUnique).map((column) => [column]),
        ...uniqueConstraints.map((constraint) => constraint.columns),
        ...indexes
            .filter(({ config }) => config.unique && !config.where && config.columns.every((column) => 'name' in column))
            .map(({ config }) => config.columns as { name?: string }[]),
    ].map((key) => toProperties(table, key));
}

/**
 * A drizzle relation does not say which side holds the reference. A foreign key
 * does; without one, the side whose columns point at the primary key of the other.
 */
function getReferences(relations: AnyRelations, name: string): TableReference[] {
    const table = getTable(relations, name);
    const foreignKeys = getTableConfig(table).foreignKeys
        .map((key) => toProperties(table, key.reference().columns).sort().join());

    return Object.entries(relations[name]!.relations).flatMap(([relation, config]) => {
        const sources = config.sourceColumns.map((column) => column._.key);
        const targets = config.targetColumns.map((column) => column._.key);

        const isOwner = foreignKeys.includes([...sources].sort().join()) || (
            isSameKey(targets, getPrimaryProperties(getTable(relations, config.targetTableName))) &&
            !isSameKey(sources, getPrimaryProperties(table))
        );

        if (config.relationType !== 'one' || config.through || !isOwner) {
            return [];
        }

        return {
            relation,
            target: config.targetTableName,
            properties: sources.map((source, index): [string, string] => [source, targets[index]!]),
        };
    });
}

export function describeTable(relations: AnyRelations, name: string): TableDescription {
    const table = getTable(relations, name);

    return {
        primaryProperties: getPrimaryProperties(table),
        uniqueProperties: getUniqueProperties(table),
        references: getReferences(relations, name),
    };
}

/** The facts rapiq needs of every table, read from the drizzle definition. */
export function buildDatamodel(relations: AnyRelations): Datamodel {
    return Object.fromEntries(Object.entries(relations).map(([name, config]) => {
        const table = getTable(relations, name);
        const primaryProperties = getPrimaryProperties(table);

        return [name, {
            columns: Object.fromEntries(Object.entries(getTableColumns(table)).map(([property, column]) => [property, {
                dataType: column.dataType,
                columnType: column.columnType,
                nullable: !column.notNull,
                primary: primaryProperties.includes(property),
            }])),
            relations: Object.fromEntries(Object.entries(config.relations).map(([property, relation]) => [property, {
                target: relation.targetTableName,
                many: relation.relationType === 'many',
            }])),
        }];
    }));
}

/**
 * Whether a value is an object of drizzle and no data: an SQL expression, a
 * column, a table, a query, a placeholder. As the value of a write, drizzle
 * runs the first two in the statement in place of binding them.
 */
export function isDrizzleObject(value: unknown): boolean {
    if (typeof value !== 'object' || value === null) {
        return false;
    }

    const { constructor } = Object.getPrototypeOf(value) ?? {};

    return isSQLWrapper(value) || (typeof constructor === 'function' && entityKind in constructor);
}

/** The properties of data that are set, `null` included. */
export function pickDefined(data: ObjectLiteral): ObjectLiteral {
    return Object.fromEntries(Object.entries(data).filter(([, value]) => typeof value !== 'undefined'));
}

/** The SQLSTATE of a driver error, which drizzle wraps. */
export function readErrorCode(error: unknown): string | undefined {
    let current = error;

    while (Error.isError(current)) {
        if ('code' in current && typeof current.code === 'string') {
            return current.code;
        }

        current = current.cause;
    }

    return undefined;
}

export function isUniqueViolationError(error: unknown): boolean {
    return readErrorCode(error) === UNIQUE_VIOLATION_CODE;
}

/** A reference to a row that does not exist, or the removal of a row that is still referred to. */
export function isForeignKeyViolationError(error: unknown): boolean {
    return readErrorCode(error) === FOREIGN_KEY_VIOLATION_CODE;
}
