/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import type { EntityRepositoryLockMode } from '@repoly/core';
import type {
    DataSource,
    DataSourceOptions,
    EntityManager,
    EntityMetadata,
    ObjectLiteral,
    Repository,
} from 'typeorm';
import { In, IsNull } from 'typeorm';
import { isPostgresFamily } from '../transaction/helpers';

/**
 * Translate the columns of a lookup by name for typeorm: null is IS NULL, an
 * array is IN. An `undefined` value throws: typeorm may be configured to drop such a
 * condition, which would answer any row.
 */
export function translateWhereConditions(where: Record<string, any>): Record<string, any> {
    const missing = Object.keys(where).find((key) => typeof where[key] === 'undefined');

    if (typeof missing !== 'undefined') {
        throw new TypeError(`The condition on ${missing} is undefined.`);
    }

    return Object.fromEntries(Object.entries(where).map(([key, value]) => {
        if (value === null) {
            return [key, IsNull()];
        }

        return [key, Array.isArray(value) ? In(value) : value];
    }));
}

/**
 * The data source of a manager, whose repositories are the ones of the manager.
 * The checks of typeorm-extension take a data source only, and would read on
 * another connection than the transaction of the manager.
 */
export function bindDataSource(manager: EntityManager): DataSource {
    const getRepository: DataSource['getRepository'] = (target) => manager.getRepository(target);

    return Object.create(manager.dataSource, { getRepository: { value: getRepository } });
}

/**
 * Drop the object of a relation from the entity when the data merged into it
 * changes the reference value and names no object itself: typeorm stores the
 * reference of the object, not the value.
 */
export function dropOutdatedRelations(metadata: EntityMetadata, entity: ObjectLiteral, data: ObjectLiteral): void {
    for (const {
        joinColumns, 
        propertyPath, 
        propertyName, 
    } of metadata.relations) {
        const parents = propertyPath.split('.').slice(0, -1);
        const read = (input: ObjectLiteral) => parents.reduce((value, name) => value?.[name], input);
        const target = read(entity);
        const source = read(data);
        const related = target?.[propertyName];

        if (!source || !related || typeof source[propertyName] !== 'undefined') {
            continue;
        }

        const isOutdated = joinColumns.some((column) => {
            const value = source[column.propertyName];

            return typeof value !== 'undefined' && value !== column.referencedColumn?.getEntityValue(related);
        });

        if (isOutdated) {
            delete target[propertyName];
        }
    }
}

/** Whether every primary column of the entity is set. Without one of them it is a new row. */
export function hasPrimaryKey(metadata: EntityMetadata, entity: ObjectLiteral): boolean {
    return metadata.primaryColumns.length > 0 && metadata.primaryColumns.every((column) => {
        const value = column.getEntityValue(entity);

        return value !== null && typeof value !== 'undefined';
    });
}

/**
 * Remember the primary key of an entity, which typeorm clears on a removal.
 * The function answered restores the properties as they were: one may hold the
 * object of a relation, whose key typeorm clears in place.
 */
export function rememberPrimaryKey(metadata: EntityMetadata, entity: ObjectLiteral): () => void {
    const restores = metadata.primaryColumns.map((column) => {
        const parents = column.propertyPath.split('.').slice(0, -1);
        const target = parents.reduce((value, name) => value?.[name], entity);
        const property = target && Object.getOwnPropertyDescriptor(target, column.propertyName);
        const value = column.getEntityValue(entity);

        return () => {
            if (target && property) {
                Object.defineProperty(target, column.propertyName, property);
            }

            if (column.getEntityValue(entity) !== value) {
                column.setEntityValue(entity, value);
            }
        };
    });

    return () => restores.forEach((restore) => restore());
}

/**
 * The typeorm lock of a lock mode. With `write-non-key` writers still wait for
 * each other on the postgres family, while the insert of a row referencing the locked one
 * does not. Other databases have no such mode and lock the row fully.
 */
export function resolveLockMode(
    lock: EntityRepositoryLockMode,
    type: DataSourceOptions['type'],
): 'pessimistic_write' | 'for_no_key_update' | undefined {
    if (lock === 'none') {
        return undefined;
    }

    return lock === 'write-non-key' && isPostgresFamily(type) ? 'for_no_key_update' : 'pessimistic_write';
}

/**
 * The number of parameters a constructor declares before the first one with a
 * default value or a rest parameter, an optional one (`?`) included. A class
 * that declares none has a `length` of 0 and takes the parameters of the one it extends.
 */
export function countConstructorParameters(input: abstract new (...args: any[]) => unknown): number {
    let current = input;

    while (current.length === 0 && current !== Function.prototype) {
        current = Object.getPrototypeOf(current);
    }

    return current.length;
}

/**
 * Insert an entity and set what `Repository.save` would: it answers null for
 * a nullable column without a value, `Repository.insert` does not.
 */
export async function insertEntity<T extends ObjectLiteral>(repository: Repository<T>, entity: T): Promise<T> {
    await repository.insert(entity as Parameters<Repository<T>['insert']>[0]);

    for (const column of repository.metadata.columns) {
        if (
            column.isNullable &&
            !column.isVirtual &&
            typeof column.default === 'undefined' &&
            typeof column.getEntityValue(entity) === 'undefined'
        ) {
            column.setEntityValue(entity, null);
        }
    }

    return entity;
}

/** Delete a property by its path, and the embedded objects this leaves empty. */
function deletePath(target: Record<string, any>, [key, ...rest]: string[]): void {
    if (typeof key === 'undefined') {
        return;
    }

    if (rest.length > 0) {
        deletePath(target[key], rest);
    }

    if (rest.length === 0 || Object.keys(target[key]).length === 0) {
        delete target[key];
    }
}

/**
 * Save an entity and hand it back without the null `Repository.save` sets on
 * it for each nullable column it did not carry: saved again, that would erase
 * the stored values. An entity that misses a column of its primary key is a new
 * row, whose columns are null indeed, and keeps them.
 */
export async function saveEntity<T extends ObjectLiteral>(repository: Repository<T>, entity: T): Promise<T> {
    const { metadata } = repository;
    const missing = hasPrimaryKey(metadata, entity) ?
        metadata.columns.filter((column) => !column.isVirtual && typeof column.getEntityValue(entity) === 'undefined') :
        [];
    const saved = await repository.save(entity);

    for (const column of missing) {
        if (column.getEntityValue(saved) === null) {
            deletePath(saved, column.propertyPath.split('.'));
        }
    }

    return saved;
}
