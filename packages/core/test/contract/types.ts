/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import type { IEntityRepository } from '@repoly/core';

/**
 * The entity the suite runs on: `id` is the primary key, `name` the name
 * property, `scopeId` the only property a lookup may be scoped to, (`name`,
 * `scopeId`) the only unique key. `scopeId` and `value` are null in a stored
 * row that was written without them, and a row without an id gets a UUID.
 */
export type ContractEntity = {
    id: string,
    name: string,
    scopeId: string | null,
    value: string | null,
};

export type EntityRepositoryContractCapabilities = {
    /**
     * A failed transaction undoes its writes. `false` for a driver that runs
     * a transaction as a passthrough. default: true
     */
    rollback?: boolean,
};

export type EntityRepositoryContractContext = {
    /** A repository without rows. */
    repository: IEntityRepository<ContractEntity>,
    teardown?: () => Promise<void>,
};

export type EntityRepositoryContractSuiteOptions = {
    /** The implementation, as named in the test output. */
    name: string,
    /** Called before each test. */
    setup: () => Promise<EntityRepositoryContractContext>,
    capabilities?: EntityRepositoryContractCapabilities,
};

/**
 * An entity whose single primary property is not named `id`. A row without a code
 * gets a UUID, and `name` is a unique key.
 */
export type ContractCodeEntity = {
    code: string,
    name: string,
    value: string | null,
};

/** An entity with a composite primary key of text columns, and no name. `value` is a unique key. */
export type ContractAssignmentEntity = {
    accountId: string,
    roleId: string,
    value: string | null,
};

export type EntityRepositoryPrimaryKeyContractContext = {
    /** A repository without rows. */
    codes: IEntityRepository<ContractCodeEntity>,
    /** A repository without rows, whose word for the entity is `assignment`. */
    assignments: IEntityRepository<ContractAssignmentEntity>,
    teardown?: () => Promise<void>,
};

export type EntityRepositoryPrimaryKeyContractSuiteOptions = {
    /** The implementation, as named in the test output. */
    name: string,
    /** Called before each test. */
    setup: () => Promise<EntityRepositoryPrimaryKeyContractContext>,
};
