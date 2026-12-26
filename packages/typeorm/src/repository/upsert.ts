/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import type { EntityMetadata, ObjectLiteral, Repository } from 'typeorm';
import { copyEntity } from './helpers';

type ColumnMetadata = EntityMetadata['columns'][number];

/**
 * The properties of the unique keys of an entity, by its constraints and its
 * unique indices. A partial index is no key: it does not hold for every row.
 */
export function getUniqueProperties(metadata: EntityMetadata): string[][] {
    return [
        ...metadata.uniques,
        ...metadata.indices.filter((index) => index.isUnique && !index.where),
    ].map(({ columns }) => columns.map((column) => column.propertyPath));
}

export function getKeyColumns(metadata: EntityMetadata, key: string[]): ColumnMetadata[] {
    return key.map((property) => metadata.findColumnWithPropertyPath(property)!);
}

/** The condition on the row that holds the key of an entity, undefined when a property of it is unset. */
export function buildKeyCondition(metadata: EntityMetadata, entity: ObjectLiteral, key: string[]): ObjectLiteral | undefined {
    const condition: ObjectLiteral = {};

    for (const column of getKeyColumns(metadata, key)) {
        const value = column.getEntityValue(entity);

        if (value === null || typeof value === 'undefined') {
            return undefined;
        }

        column.setEntityValue(condition, value);
    }

    return condition;
}

/**
 * The columns an upsert replaces in a stored row. Not the primary key and the
 * key it matched by, and neither what the database computes, nor what typeorm
 * sets (create and update date, version), nor what no update writes.
 */
function isReplaced(column: ColumnMetadata, key: string[]): boolean {
    const isManaged = column.isCreateDate || column.isUpdateDate || column.isVersion;
    const isComputed = !!column.asExpression || !!column.generatedType || column.isGenerated || column.isVirtualProperty;
    // a join column without a property of its own is virtual, but written
    const isUnnamed = column.isVirtual && !column.relationMetadata;

    return !column.isPrimary &&
        !key.includes(column.propertyPath) &&
        !isManaged &&
        !isComputed &&
        !isUnnamed &&
        column.isInsert &&
        column.isUpdate;
}

/**
 * Upsert entities with one `INSERT ... ON CONFLICT ... DO UPDATE ...
 * RETURNING`, of which no two may have the same key, and answer the rows as a
 * read does. For the postgres family.
 */
export async function upsertEntities<T extends ObjectLiteral>(
    repository: Repository<T>,
    entities: T[],
    key: string[],
): Promise<T[]> {
    const { metadata } = repository;
    const names = (columns: ColumnMetadata[]) => columns.map((column) => column.databaseName);
    const keyNames = names(getKeyColumns(metadata, key));
    const replaced = names(metadata.columns.filter((column) => isReplaced(column, key)));
    const read = metadata.columns.filter((column) => column.isSelect && !column.isVirtual && !column.isVirtualProperty);

    const { generatedMaps } = await repository
        .createQueryBuilder()
        .insert()
        // typeorm sets what the database generates on the objects it is handed
        .values(entities.map((entity) => copyEntity(metadata, entity)))
        // without a column to replace the statement would answer no row: set the key to what it is
        .orUpdate(replaced.length > 0 ? replaced : keyNames, keyNames)
        .returning(read.map((column) => column.propertyPath))
        .execute();

    return generatedMaps.map((row) => {
        const entity = repository.create();

        read.forEach((column) => column.setEntityValue(entity, column.getEntityValue(row)));

        return entity;
    });
}

/**
 * Turn a new entity into the replacement of a stored row, in place: a
 * column an upsert replaces and the entity leaves out gets its default, else
 * null, and every other one what is stored.
 */
export function replaceStoredEntity(metadata: EntityMetadata, entity: ObjectLiteral, stored: ObjectLiteral, key: string[]): void {
    for (const column of metadata.columns) {
        if (!isReplaced(column, key)) {
            // undefined for a column no read selects: the save leaves it alone
            if (!column.isVirtual && !column.isVirtualProperty) {
                column.setEntityValue(entity, column.getEntityValue(stored));
            }
        } else if (typeof column.getEntityValue(entity) === 'undefined') {
            if (column.isVirtual) {
                column.relationMetadata!.setEntityValue(entity, null);
            } else {
                // a function is the SQL expression of the default, which typeorm writes as one
                column.setEntityValue(entity, column.default ?? null);
            }
        }
    }
}

/** The values of the columns an upsert replaces, for an UPDATE of their own. */
export function pickReplacedValues(metadata: EntityMetadata, entity: ObjectLiteral, key: string[]): ObjectLiteral {
    const values: ObjectLiteral = {};

    for (const column of metadata.columns) {
        if (isReplaced(column, key)) {
            column.setEntityValue(values, column.getEntityValue(entity));
        }
    }

    return values;
}
