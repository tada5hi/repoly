/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import type { IEntityRepository } from '@repoly/core';

/**
 * The entity the suite runs on: `id` is the primary key, `name` the name
 * column, (`name`, `scopeId`) the only unique key. Every write of the suite
 * carries an id.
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
