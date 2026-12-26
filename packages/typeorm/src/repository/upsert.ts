/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import type {
    DataSource,
    EntityMetadata,
    ObjectLiteral,
    Repository,
} from 'typeorm';
import { copyEntity } from './helpers';

type ColumnMetadata = EntityMetadata['columns'][number];

function isUnset(value: unknown): value is null | undefined {
    return value === null || typeof value === 'undefined';
}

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

/** The default of a column as an entity holds it, undefined without one, or for an SQL expression. */
function readDefault({ driver }: DataSource, column: ColumnMetadata): unknown {
    const { default: value } = column;

    // the metadata holds it as the database does: typeorm encodes what an entity holds
    return isUnset(value) || typeof value === 'function' ? undefined : driver.prepareHydratedValue(value, column);
}

/** The value of a key column, which is its default when the entity leaves the property out. */
function readKeyValue(dataSource: DataSource, column: ColumnMetadata, entity: ObjectLiteral): unknown {
    const value = column.getEntityValue(entity);

    return typeof value === 'undefined' ? readDefault(dataSource, column) : value;
}

/**
 * The key of an entity as it is stored, to tell the entities of one statement
 * apart. Undefined when the entity leaves a property of it to an SQL
 * expression, whose value is not known.
 */
export function readStoredKey(dataSource: DataSource, columns: ColumnMetadata[], entity: ObjectLiteral): unknown[] | undefined {
    const isUnknown = columns.some((column) => (
        typeof column.default === 'function' && !column.isPrimary && typeof column.getEntityValue(entity) === 'undefined'
    ));

    return isUnknown ? undefined : columns.map((column) => {
        const value = readKeyValue(dataSource, column, entity);

        return isUnset(value) ? value : dataSource.driver.preparePersistentValue(value, column);
    });
}

/**
 * Whether an INSERT may take the entity: it is refused without a column no
 * update writes, before the conflict is seen that would keep the stored value.
 */
export function isInsertable(metadata: EntityMetadata, entity: ObjectLiteral): boolean {
    return metadata.columns.every((column) => (
        column.isUpdate ||
        column.isNullable ||
        column.isGenerated ||
        column.isCreateDate ||
        column.isVirtualProperty ||
        !isUnset(column.default) ||
        !isUnset(column.getEntityValue(entity))
    ));
}

/** The condition on the row that holds the key of an entity, undefined when a property of it is unset. */
export function buildKeyCondition(dataSource: DataSource, metadata: EntityMetadata, entity: ObjectLiteral, key: string[]): ObjectLiteral | undefined {
    const condition: ObjectLiteral = {};

    for (const column of getKeyColumns(metadata, key)) {
        const value = readKeyValue(dataSource, column, entity);

        if (isUnset(value)) {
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
    const { metadata, manager: { dataSource } } = repository;
    const names = (columns: ColumnMetadata[]) => columns.map((column) => column.databaseName);
    const keyNames = names(getKeyColumns(metadata, key));
    const replaced = names(metadata.columns.filter((column) => isReplaced(column, key)));
    const read = metadata.columns.filter((column) => column.isSelect && !column.isVirtual && !column.isVirtualProperty);

    const { raw } = await repository
        .createQueryBuilder()
        .insert()
        // typeorm sets what the database generates on the objects it is handed
        .values(entities.map((entity) => copyEntity(metadata, entity)))
        // without a column to replace the statement would answer no row: set the key to what it is
        .orUpdate(replaced.length > 0 ? replaced : keyNames, keyNames)
        .returning(read.map((column) => column.propertyPath))
        .execute();

    // one a trigger skipped is not answered, and the others can not be told apart by their position
    if (raw.length !== entities.length) {
        throw new Error(`A row of ${metadata.name} is not stored after its upsert.`);
    }

    // not `generatedMaps`: typeorm leaves the values there as the driver reads them
    return raw.map((row: ObjectLiteral) => {
        const entity = repository.create();

        read.forEach((column) => column.setEntityValue(
            entity,
            dataSource.driver.prepareHydratedValue(row[column.databaseName], column),
        ));

        return entity;
    });
}

/**
 * Turn a new entity into the replacement of a stored row, in place: a
 * column an upsert replaces and the entity leaves out gets its default, else
 * null, and every other one what is stored.
 */
export function replaceStoredEntity(
    dataSource: DataSource,
    metadata: EntityMetadata,
    entity: ObjectLiteral,
    stored: ObjectLiteral,
    key: string[],
): void {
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
                column.setEntityValue(entity, typeof column.default === 'function' ? column.default : readDefault(dataSource, column) ?? null);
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
