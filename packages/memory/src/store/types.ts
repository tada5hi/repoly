/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import type { EntityRepositoryLockMode, ObjectLiteral } from 'repoly';
import type { LockMode } from './constants';
import type { MemoryTransaction } from './transaction';

/** A reference to an entity of the same store, a foreign key. */
export type MemoryEntityReference<T extends ObjectLiteral = ObjectLiteral> = {
    /**
     * The property of the relation: `validateRelations` attaches the
     * referenced entity to it, and an `EntityRelationError` names it. A
     * write does not store it.
     */
    relation: string,
    /**
     * Each property that holds a reference value, with the property of the
     * referenced entity it names (`{ runId: 'id' }`). The latter ones are its
     * primary key or one of its unique keys.
     */
    properties: { [K in keyof T & string]?: string },
    /** The name of the referenced entity in the store. */
    entity: string,
};

/** What a store knows of an entity. */
export type MemoryEntityDefinition = {
    entity: string,
    primaryProperties: string[],
    uniqueProperties: string[][],
    references: MemoryEntityReference[],
};

/** The last write of a transaction to a row. */
export type RowWrite = {
    /** Null for a removed row. */
    row: ObjectLiteral | null,
    /** Whether it was removed and inserted again: it is the last row then. */
    isMoved: boolean,
};

export type LockWaiter = {
    transaction: MemoryTransaction,
    /** What the statement that waits runs in. */
    scope: TransactionScope,
    lock: Lock,
    mode: LockMode,
    resolve: () => void,
    reject: (reason: unknown) => void,
};

export type Lock = {
    name: string,
    /** The strongest lock each transaction holds. */
    holders: Map<MemoryTransaction, LockMode>,
    /** In the order of the requests. */
    queue: LockWaiter[],
};

/** What a call of `transaction` opened: the transaction itself, or a savepoint in the one of `parent`. */
export type TransactionScope = {
    transaction: MemoryTransaction,
    parent?: TransactionScope,
    isEnded?: boolean,
    /** Set by a failed batch, whose references were not checked: nothing of the scope may be kept. */
    failure?: { reason: unknown },
};

export type StoreRowsBinding = {
    /** Undefined outside of a transaction. */
    scope?: TransactionScope,
    /** What a single-entity read locks. */
    lock: EntityRepositoryLockMode,
    /** The checks the batch leaves to its end. */
    batch?: ReferenceCheck[],
};

/** What the end of a statement has to check. */
export type ReferenceCheck = {
    /** The row with this key was written: the entity it refers to has to exist. */
    key: string,
    reference: MemoryEntityReference,
} | {
    /** This row was removed, or a key of it changed: none may refer to it. */
    removed: ObjectLiteral,
};
