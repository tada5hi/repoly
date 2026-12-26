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
    SQL,
    entityKind,
    getColumns,
    is,
    isSQLWrapper,
} from 'drizzle-orm';
import type { PgColumn } from 'drizzle-orm/pg-core';
import { PgTable, getTableConfig } from 'drizzle-orm/pg-core';
import type { TableDescription, TableReference } from './types';

/** What a write that postgres refused broke, as far as its error says. */
type DriverError = {
    /** The SQLSTATE. */
    code: string,
    table?: string,
    column?: string,
    constraint?: string,
};

/**
 * The values of the key of an entity, where a property it leaves out counts as
 * its default. Undefined when that is an SQL expression or a function, whose
 * value is not known: not for the primary key, where it is a new one.
 */
export function readKey(columns: Record<string, PgColumn>, entity: ObjectLiteral, key: string[]): unknown[] | undefined {
    const isUnknown = key.some((property) => {
        const {
            primary, 
            defaultFn, 
            default: value, 
        } = columns[property]!;

        return typeof entity[property] === 'undefined' && !primary && (!!defaultFn || is(value, SQL));
    });

    return isUnknown ? undefined : key.map((property) => {
        const { primary, default: value } = columns[property]!;

        return typeof entity[property] === 'undefined' && !primary ? value : entity[property];
    });
}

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

/** The error of the driver, which drizzle wraps. */
export function readDriverError(error: unknown): DriverError | undefined {
    let current = error;

    while (Error.isError(current)) {
        if ('code' in current && typeof current.code === 'string') {
            return current as unknown as DriverError;
        }

        current = current.cause;
    }

    return undefined;
}

export function readErrorCode(error: unknown): string | undefined {
    return readDriverError(error)?.code;
}

/** The property of a column the error names, undefined for one of another table (a hook wrote there). */
export function findErrorProperty(table: PgTable, { table: tableName, column }: DriverError): string | undefined {
    if (!column || tableName !== getTableConfig(table).name) {
        return undefined;
    }

    return Object.entries(getTableColumns(table)).find(([, { name }]) => name === column)?.[0];
}

/** The longest identifier of postgres, which cuts off the rest of a constraint name. */
const IDENTIFIER_LENGTH_MAX = 63;

/**
 * The relation of the foreign key the error names, by the name drizzle gives
 * the constraint. The error names the table that refers, for a refused
 * removal too. Undefined for a constraint the definition does not know, or one
 * without a relation.
 */
export function findErrorRelation(relations: AnyRelations, { table: tableName, constraint }: DriverError): string | undefined {
    for (const name of Object.keys(relations)) {
        const table = getTable(relations, name);
        const { name: ownName, foreignKeys } = getTableConfig(table);
        const foreignKey = ownName === tableName ?
            foreignKeys.find((key) => key.getName().slice(0, IDENTIFIER_LENGTH_MAX) === constraint) :
            undefined;

        if (foreignKey) {
            const properties = toProperties(table, foreignKey.reference().columns);

            return getReferences(relations, name)
                .find((reference) => isSameKey(reference.properties.map(([source]) => source), properties))
                ?.relation;
        }
    }

    return undefined;
}
