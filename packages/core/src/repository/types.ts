/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import type {
    FiltersBuildInput,
    ICondition,
    IQuery,
    QueryBuildInput,
} from '@rapiq/core';

export type ObjectLiteral = Record<string, any>;

/**
 * The pagination actually applied to a list query.
 */
export type EntityRepositoryPaginationMeta = {
    limit?: number,
    offset?: number,
};

export type EntityRepositoryFindManyResult<T> = {
    data: T[],
    meta: EntityRepositoryPaginationMeta & {
        /** Number of matching entities, regardless of the pagination. */
        total: number,
    },
};

/** Narrows a name lookup of `IEntityRepository`. */
export type EntityRepositoryLookupOptions = {
    /**
     * Property name to value the entity has to match besides its name.
     * Absent leaves the lookup open. An `undefined` value (an owner that could
     * not be resolved) matches nothing, a property the repository is not
     * configured to scope by throws a `TypeError`.
     */
    scope?: Record<string, unknown>,
};

/**
 * - `none`: no lock.
 * - `read`: the entity stays as it is until the transaction ends: others may
 *   read it with the same lock meanwhile, a writer waits. For a transaction
 *   that writes other entities on the strength of this one. Two transactions
 *   that hold it and then both write the entity deadlock: read an entity that
 *   will be written with `write`.
 * - `write`: the read locks the entity against other writers until the
 *   transaction ends.
 * - `write-non-key`: like `write`, for a writer that will not change the
 *   identity of the entity, so that, where the store supports it, others may
 *   start referring to the entity meanwhile. A store without that distinction
 *   treats it as `write`.
 */
export type EntityRepositoryLockMode = 'none' | 'read' | 'write' | 'write-non-key';

export type EntityRepositoryTransactionOptions = {
    /**
     * Lock taken by single-entity reads (`findOneBy`, `findOneById`) inside the
     * callback. default: the lock of the transaction a nested call runs in,
     * else 'none'
     */
    lock?: EntityRepositoryLockMode,
    /**
     * Run in the transaction already open on this repository instead of
     * opening another. A joined callback shares the outer transaction: its
     * writes are discarded only when the outer one rolls back, so an error it
     * throws that the outer callback catches leaves them. default: true
     */
    join?: boolean,
};

export type EntityRepositoryChunkOptions = {
    /**
     * The most rows written at once, a positive integer. An implementation may
     * write fewer, down to one, and never writes more than 900. default: 500
     */
    chunkSize?: number,
};

/** Options of the writes that take an id in place of an entity (`updateById`, `removeById`). */
export type EntityRepositoryByIdOptions = {
    /**
     * Whether the implementation may read the entity before it writes, so
     * that what it runs for an entity on a `save` or a `remove` (a hook, a
     * subscriber of its store, an override of a subclass) runs with it. With
     * `false` it writes without reading the entity where it can, and what
     * needs the entity gets none or does not run. default: true
     */
    load?: boolean,
};

/** Options of `removeManyBy`. */
export type EntityRepositoryRemoveManyByOptions = {
    /**
     * Whether the implementation may read the entities before it removes
     * them, so that what it runs for an entity on a removal (a hook) runs.
     * With `false` it removes them in one statement. default: true
     */
    load?: boolean,
};

export type EntityRepositoryMergeOptions = {
    /**
     * What a property that is `undefined` in the data does. `skip` leaves the
     * one of the entity alone. `clear` sets it to `null`, which a save stores
     * (it takes `undefined` for a property to leave alone), except for a
     * primary property. A property the data does not have is left alone by
     * both, and so is one inside of a nested object: an implementation may
     * refuse or skip `null` for the object itself. default: 'skip'
     */
    undefined?: 'skip' | 'clear',
};

export type EntityRepositoryUpsertOptions<T extends ObjectLiteral = ObjectLiteral> = {
    /**
     * The properties of the key that identifies the entity to replace: the
     * primary key, or one declared unique key, in any order. default: the
     * primary key
     */
    by?: (keyof T & string)[],
};

export type EntityRepositoryUpsertManyOptions<T extends ObjectLiteral = ObjectLiteral> =    EntityRepositoryUpsertOptions<T> &
    EntityRepositoryChunkOptions;

/**
 * A read that finds nothing answers `null`, it never throws. The primary key
 * is the one of the entity: a single property of any name, or several.
 */
export interface IEntityRepository<T extends ObjectLiteral = ObjectLiteral> {
    /**
     * A list read for a caller, by a decoded query or by the input `defineQuery`
     * of `@rapiq/core` builds one from. Text is compared without regard to
     * case, as rapiq does by default.
     *
     * @throws TypeError when a filter of a build input is `undefined`, as for
     * `findManyBy`. A decoded query is taken as it is.
     */
    findMany(query?: QueryBuildInput<T> | IQuery): Promise<EntityRepositoryFindManyResult<T>>;

    /**
     * Find by the primary key, which has to be a single property.
     *
     * @throws TypeError when the entity has no single primary property, or when
     * the id is `undefined`, a programming error as for `findOneBy`.
     */
    findOneById(id: string): Promise<T | null>;

    findOneByName(name: string, options?: EntityRepositoryLookupOptions): Promise<T | null>;

    /**
     * By the primary key first, then by name. By name only when the entity has
     * no single primary property. `options` narrow the lookup by name only.
     */
    findOneByIdOrName(idOrName: string, options?: EntityRepositoryLookupOptions): Promise<T | null>;

    /**
     * By a record of field to value, or by a condition built with
     * `@rapiq/core` (`eq`, `or`, `not`, ..., ready filters). In a record a
     * `null` value matches a value that is null, an array matches any of the
     * listed values, and an object holds operators (`{ $gte: 18 }`)
     * or the fields of a relation. A negated condition matches an unset
     * property too. Text equality is the one of the property, not folded as in
     * `findMany`. The entities come in the order of the store: an ordered read
     * is a `findMany` with `sorts`.
     *
     * Every condition is applied or refused, none is dropped. One that
     * requires the single primary property to equal a value no entity can have
     * matches nothing; below an OR or a NOT such a value may be refused.
     *
     * **Never put an unchecked value from outside into a record**: an object
     * is read as operators, so `{ secret: body.secret }` with
     * `{"$ne":"x"}` for the secret matches almost every row. Validate it as a
     * scalar, or pass it through `eq('secret', value)`, which never reads an
     * object as operators. It refuses every object with a top level key that
     * starts with `$`, a legitimate JSON document such as `{ $schema: ... }`
     * or `{ $ref: ... }` included.
     *
     * @throws TypeError when `where` is neither a plain object nor a built
     * condition, a value is `undefined`, the value of a built condition looks
     * like operators, or a group or an object holds no condition, before anything is read: dropping it would widen
     * the read. `{}` matches every row.
     */
    findManyBy(where: FiltersBuildInput<T> | ICondition): Promise<T[]>;

    /**
     * Matches like `findManyBy`, and takes no unchecked value from outside in a
     * record either. With the lock of a transaction it reads the
     * entity alone: a condition on a relation may be refused there
     * with a `TypeError`.
     */
    findOneBy(where: FiltersBuildInput<T> | ICondition): Promise<T | null>;

    /** Build an entity without storing it. It gets no primary key: a write may generate a missing one. */
    create(data: Partial<T>): T;

    /**
     * Apply data to an entity without storing it. A property that is
     * `undefined` in `data` is left alone, or set to `null` with
     * `{ undefined: 'clear' }`.
     */
    merge(entity: T, data: Partial<T>, options?: EntityRepositoryMergeOptions): T;

    /**
     * Insert or update by primary key: an entity that misses a property of it is
     * a new one. An update leaves a property alone that is absent or `undefined`
     * in the entity; `null` sets it to null.
     *
     * A relation is written by its reference value (e.g. `accountId`). Do not
     * pass the object of a relation instead: an implementation may ignore it.
     * To change the reference of an entity that holds the object, `merge` the
     * new reference value: it wins over the object.
     *
     * Answers the entity as passed plus what the store generated (e.g. an
     * update date). A nullable property it did not carry stays absent, so that
     * saving it again changes nothing. A new entity without a primary
     * key carries every property as it is stored.
     *
     * @throws EntityConflictError when a unique key is already stored.
     * @throws EntityRelationError when the store refuses a reference to an
     * entity that does not exist.
     * @throws EntityValidationError when the store refuses a value: null for a
     * property that has to be set, one that is too long or of a wrong type.
     * This holds for every write.
     */
    save(entity: T): Promise<T>;

    /**
     * Insert, never overwrite. The entity answered is a copy of the one
     * passed, which is left as it was. The copy carries every property as it
     * is stored: a generated one is set, a nullable one the entity did not
     * carry is null.
     *
     * @throws EntityConflictError when the primary key or a unique key is already stored.
     * @throws EntityRelationError when the store refuses a reference to an
     * entity that does not exist.
     */
    insert(entity: T): Promise<T>;

    /**
     * Insert, or replace the stored entity that holds the same key: the
     * primary key, or the unique key `by` names. No other writer comes between
     * the two: of several callers with one key, one inserts and the others
     * replace.
     *
     * A replaced entity keeps its stored primary key, whatever the one passed
     * carries, and a creation date where the implementation knows which one it is. Every
     * other property is replaced: one that is absent or `undefined` gets the
     * value a new entity would (its default, else null), unlike with `save`.
     * That holds for a property of the key as well. As in a unique index, one
     * that is null equals none: such an entity is inserted.
     *
     * Answers the entity as it is stored, as a new object. The one passed is
     * left as it was.
     *
     * An implementation may write in one statement: what it runs for an
     * entity on a `save` (a hook, a subscriber of its store) may not run.
     *
     * @throws TypeError when `by` names neither the primary key nor a declared
     * unique key.
     * @throws EntityConflictError when another key of the entity is taken by
     * another one.
     * @throws EntityRelationError as `save`.
     */
    upsert(entity: T, options?: EntityRepositoryUpsertOptions<T>): Promise<T>;

    /**
     * `upsert` for many entities, all or nothing as `saveMany`. Of several
     * with the same key the last one wins.
     *
     * Answers one entity per entity passed, in their order, each as its own
     * write stored it.
     *
     * @throws TypeError as `upsert`, and when `chunkSize` is no positive integer.
     * @throws EntityConflictError as `upsert`.
     * @throws EntityRelationError as `save`.
     */
    upsertMany(entities: T[], options?: EntityRepositoryUpsertManyOptions<T>): Promise<T[]>;

    /**
     * Set the properties `patch` names on the entity of that primary key,
     * which has to be a single property. No entity is inserted when none has
     * the id. A property that is `undefined` in the patch is left alone,
     * `null` sets it to null. What the store generates for an update (e.g. an
     * update date) is set as well; an implementation that read the entity may
     * write nothing when the patch changes none of its values.
     *
     * By default an implementation may read the entity first and write it as
     * `save` does, so that what it runs for an entity (a hook, a subscriber
     * of its store) runs. With `load: false` it writes in one statement
     * without that read where it can, and such a hook or subscriber gets no
     * entity or does not run. Both answer the same, and refuse the same.
     *
     * Answers whether an entity has the id, also when the patch changed none
     * of its values. An id no entity can have answers `false`. A patch without
     * a defined property writes nothing and answers whether the entity exists.
     *
     * @throws TypeError when the entity has no single primary property, the id
     * is no string (`undefined`, `null`, a number, an object), or the patch
     * names the primary property or anything but a property the entity itself
     * stores (the object of a relation, an unknown key, `__proto__`) or holds
     * a function as a value, before anything is written.
     * @throws EntityConflictError when a unique key is already stored.
     * @throws EntityRelationError when the store refuses a reference to an
     * entity that does not exist.
     */
    updateById(id: string, patch: Partial<T>, options?: EntityRepositoryByIdOptions): Promise<boolean>;

    /**
     * Removing an entity that is not stored is a no-op. The entity passed keeps its primary key.
     *
     * @throws EntityRelationError when the store refuses the removal of an
     * entity that is still referred to.
     */
    remove(entity: T): Promise<void>;

    /**
     * Delete the entity of that primary key, which has to be a single
     * property. Answers whether an entity was deleted: of two callers that
     * remove the same id at once, one gets `true`. An id no entity can have
     * answers `false`.
     *
     * By default an implementation may read the entity first and remove it
     * as `remove` does, so that what it runs for an entity (a hook, a
     * subscriber of its store) runs. With `load: false` it deletes in one
     * statement without that read where it can, and such a hook or
     * subscriber gets no entity or does not run. Both answer the same.
     *
     * @throws TypeError when the entity has no single primary property, or the
     * id is no string (`undefined`, `null`, a number, an object), before
     * anything is deleted.
     * @throws EntityRelationError when the store refuses the removal of an
     * entity that is still referred to.
     */
    removeById(id: string, options?: EntityRepositoryByIdOptions): Promise<boolean>;

    /**
     * `save` for many entities, all or nothing: when one is refused, none is
     * stored. Inside of an open transaction, discarding what was written is
     * left to that one, as for a joined callback of `transaction`.
     *
     * Answers the entities in the order passed. Pass each entity once. The
     * order of the writes is the one of the implementation: do not rely on one
     * entity freeing the unique key of another.
     *
     * @throws EntityConflictError when a unique key is already stored.
     * @throws EntityRelationError as `save`.
     * @throws TypeError when `chunkSize` is no positive integer.
     */
    saveMany(entities: T[], options?: EntityRepositoryChunkOptions): Promise<T[]>;

    /**
     * `remove` for many entities, all or nothing as `saveMany`. One that is
     * not stored is ignored. Pass each entity once.
     *
     * @throws EntityRelationError as `remove`.
     * @throws TypeError when `chunkSize` is no positive integer.
     */
    removeMany(entities: T[], options?: EntityRepositoryChunkOptions): Promise<void>;

    /**
     * Remove every entity `findManyBy` finds by the condition, all or
     * nothing, and answer how many were removed. The condition is refused and
     * matched as there, and takes no unchecked value from outside in a record
     * either. One on a relation may be refused with a `TypeError`.
     *
     * An implementation removes them in one statement where nothing it runs
     * for an entity on a `remove` needs them. By default it may read them
     * first to run a hook, `load: false` forbids it.
     *
     * @throws TypeError as `findManyBy`, and for a condition that names
     * nothing (`{}`), before anything is removed.
     * @throws EntityRelationError as `remove`.
     */
    removeManyBy(
        where: FiltersBuildInput<T> | ICondition,
        options?: EntityRepositoryRemoveManyByOptions,
    ): Promise<number>;

    /**
     * Check that every relation `data` refers to, by its reference value (e.g.
     * `accountId`), names an entity that exists, and attach that entity to the
     * relation property of `data`. A relation is left alone unless `data` has
     * all of its reference values (`undefined` is none), and when one that
     * may be null is `null`. In a transaction an entity written there exists.
     *
     * @throws EntityRelationError when a referenced entity does not exist. It
     * is an `EntityValidationError`.
     */
    validateRelations(data: Partial<T>): Promise<void>;

    /**
     * Check the unique keys of `data`, leaving out the entity `existing`. A
     * property `data` does not define is taken from `existing`, else it is null.
     *
     * Two null properties are equal here, unless the whole key is null: this
     * refuses a duplicate that a unique index may let through on a write. In a
     * transaction the entities written and removed there count.
     *
     * @throws EntityConflictError when another entity holds one of them.
     */
    checkUniqueness(data: Partial<T>, existing?: T): Promise<void>;

    /**
     * Run `fn` in a transaction, with a repository of the same class bound to
     * it. When `fn` throws, its writes are discarded and the same error is
     * rethrown. A callback that joined an open transaction leaves discarding
     * to that one, see `EntityRepositoryTransactionOptions.join`.
     *
     * A write or a locking read the store gives up on to resolve a deadlock
     * throws an `EntityDeadlockError`: run the whole transaction again.
     *
     * After a write failed, the transaction may be unusable, also when `fn`
     * catches the error (it is on postgres). A failure `fn` wants to survive,
     * e.g. a conflict, belongs in a nested transaction with `join: false`.
     * Nested ones of one transaction must not run in parallel: they nest, they
     * do not interleave.
     */
    transaction<R>(
        fn: (repository: this) => Promise<R>,
        options?: EntityRepositoryTransactionOptions,
    ): Promise<R>;
}
