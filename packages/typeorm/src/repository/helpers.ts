/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import type { EntityRepositoryLockMode } from 'repoly';
import type {
    DataSource,
    DataSourceOptions,
    EntityManager,
    EntityMetadata,
    InsertEvent,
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
 * The typeorm repository on another manager, e.g. the one of a transaction.
 *
 * @throws TypeError when typeorm can not rebuild it: a subclass with a constructor of its own.
 */
export function bindRepository<R extends Repository<any>>(manager: EntityManager, repository: R): R {
    if (repository.manager === manager) {
        return repository;
    }

    let cause: unknown;

    try {
        const output = manager.withRepository(repository);

        // a constructor with other parameters takes the target for one of them, and may not fail
        if (output.manager === manager) {
            return output;
        }
    } catch (e) {
        cause = e;
    }

    throw new TypeError(
        `typeorm can not rebuild ${repository.constructor.name} on another manager: its constructor does not take (target, manager, queryRunner).`,
        cause ? { cause } : undefined,
    );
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

        // null is no object either: typeorm does not merge it over one
        if (!source || !related || (source[propertyName] ?? null) !== null) {
            continue;
        }

        const isOutdated = joinColumns.some((column) => {
            const value = source[column.propertyName];

            return typeof value !== 'undefined' && value !== column.referencedColumn?.getEntityValue(related);
        });

        if (isOutdated && source[propertyName] === null) {
            target[propertyName] = null;
        } else if (isOutdated) {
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
): 'pessimistic_read' | 'pessimistic_write' | 'for_no_key_update' | undefined {
    if (lock === 'none') {
        return undefined;
    }

    if (lock === 'read') {
        return 'pessimistic_read';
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
 * A copy of an entity for a write that completes it (a generated id, null for
 * a missing nullable column), of the same class. The embedded objects are
 * copied too, since a column of one is set inside of it; a relation keeps its
 * object.
 */
export function copyEntity<T extends ObjectLiteral>(metadata: Pick<EntityMetadata, 'embeddeds'>, entity: T): T {
    const copy: ObjectLiteral = Object.assign(Object.create(Object.getPrototypeOf(entity)), entity);

    for (const embedded of metadata.embeddeds) {
        const value = copy[embedded.propertyName];

        if (value && typeof value === 'object' && !Array.isArray(value)) {
            copy[embedded.propertyName] = copyEntity(embedded, value);
        }
    }

    return copy as T;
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
 * Remember the columns of a stored entity that it does not carry.
 * `Repository.save` sets null on it for each nullable one, which would erase
 * the stored value when it is saved again: the function answered removes them. An
 * entity that misses a column of its primary key is a new row, whose columns
 * are null indeed, and keeps them.
 */
function rememberMissingColumns(metadata: EntityMetadata, entity: ObjectLiteral): (saved: ObjectLiteral) => void {
    const missing = hasPrimaryKey(metadata, entity) ?
        metadata.columns.filter((column) => !column.isVirtual && typeof column.getEntityValue(entity) === 'undefined') :
        [];

    return (saved) => {
        for (const column of missing) {
            if (column.getEntityValue(saved) === null) {
                deletePath(saved, column.propertyPath.split('.'));
            }
        }
    };
}

/** Save an entity and hand it back without the null typeorm sets (`rememberMissingColumns`). */
export async function saveEntity<T extends ObjectLiteral>(repository: Repository<T>, entity: T): Promise<T> {
    const clean = rememberMissingColumns(repository.metadata, entity);
    const saved = await repository.save(entity);

    clean(saved);

    return saved;
}

/** The parameters better-sqlite3 binds in one statement, the lowest bound of the databases. */
const STATEMENT_PARAMETERS_MAX = 32_766;

/** `chunkSize`, or fewer rows when their columns would not fit into one statement. */
export function boundChunkSize(metadata: EntityMetadata, chunkSize: number): number {
    return Math.min(chunkSize, Math.max(1, Math.floor(STATEMENT_PARAMETERS_MAX / metadata.columns.length)));
}

/** `saveEntity` for many entities, in one transaction of typeorm. */
export async function saveEntities<T extends ObjectLiteral>(
    repository: Repository<T>,
    entities: T[],
    chunkSize: number,
): Promise<T[]> {
    const { metadata } = repository;
    const cleans = entities.map((entity) => rememberMissingColumns(metadata, entity));
    const chunk = boundChunkSize(metadata, chunkSize);

    try {
        return await repository.save(entities, { chunk });
    } finally {
        // also when a later chunk is refused: typeorm set the null of the ones before it
        cleans.forEach((clean, index) => clean(entities[index]!));
    }
}

/**
 * Remember the properties of entities, which a write completes. The function
 * answered restores them after a rollback, so that the write can be repeated:
 * an entity completed from a discarded row holds a generated id and stored
 * attributes in place of the ones to write.
 */
export function rememberProperties(entities: ObjectLiteral[]): () => void {
    const snapshots = entities.map((entity) => Object.getOwnPropertyDescriptors(entity));

    return () => entities.forEach((entity, index) => {
        const snapshot = snapshots[index]!;

        for (const key of Object.keys(entity)) {
            if (!Object.hasOwn(snapshot, key)) {
                delete entity[key];
            }
        }

        Object.defineProperties(entity, snapshot);
    });
}

/** The error each entity `writeStoredEntity` watches is refused with, in place of its insert. */
const refusals = new WeakMap<object, Error>();

/** The data sources that hold the subscriber of `writeStoredEntity`. */
const guarded = new WeakSet<DataSource>();

/**
 * Run the write of an entity that was read from its row, and answer whether
 * the row was still there. `Repository.save` inserts an entity whose row it
 * does not find, so a row that is removed between the read and the write
 * (by another flow on the connection of better-sqlite3, or by the same
 * transaction) would be stored again. A subscriber refuses that insert
 * before its statement, by the identity of the entity: a write that hands
 * typeorm a copy of it is not covered.
 */
export async function writeStoredEntity(
    dataSource: DataSource,
    entity: object,
    write: () => Promise<unknown>,
): Promise<boolean> {
    if (!guarded.has(dataSource)) {
        // one per data source, for good: a list that changes per write could skip a subscriber
        dataSource.subscribers.push({
            beforeInsert(event: InsertEvent<object>) {
                const refusal = event.entity && refusals.get(event.entity);

                if (refusal) {
                    throw refusal;
                }
            },
        });
        guarded.add(dataSource);
    }

    const refusal = new Error('The row of the entity is not stored any more.');

    refusals.set(entity, refusal);

    try {
        await write();

        return true;
    } catch (e) {
        if (e === refusal) {
            return false;
        }

        throw e;
    } finally {
        refusals.delete(entity);
    }
}

/** The calls that run or wait, by data source and key. */
const queues = new WeakMap<DataSource, Map<string, Promise<unknown>>>();

/**
 * Run `fn` after every earlier call of the same key has settled: what a row
 * lock does on a database that has one, for the flows of one process on a
 * driver without (better-sqlite3). A call of the same key inside of `fn`
 * waits for itself.
 */
export async function runQueued<O>(dataSource: DataSource, key: string, fn: () => Promise<O>): Promise<O> {
    const queue = queues.get(dataSource) ?? new Map<string, Promise<unknown>>();
    const output = (queue.get(key) ?? Promise.resolve()).then(fn);
    const settled = output.catch(() => undefined);

    queues.set(dataSource, queue);
    queue.set(key, settled);

    try {
        return await output;
    } finally {
        if (queue.get(key) === settled) {
            queue.delete(key);
        }
    }
}
