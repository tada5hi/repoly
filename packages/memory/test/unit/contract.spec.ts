/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import type { ContractAssignmentEntity, ContractCodeEntity, ContractEntity } from '../../../core/test/contract';
import {
    defineEntityRepositoryContractSuite,
    defineEntityRepositoryPrimaryKeyContractSuite,
} from '../../../core/test/contract';
import { MemoryEntityRepository } from '../../src';

defineEntityRepositoryContractSuite({
    name: 'memory',
    setup: async () => ({
        repository: new MemoryEntityRepository<ContractEntity>({
            defaults: { scopeId: null, value: null },
            scopeProperties: ['scopeId'],
            uniqueKeys: [['name', 'scopeId']],
        }),
    }),
});

defineEntityRepositoryPrimaryKeyContractSuite({
    name: 'memory',
    setup: async () => ({
        codes: new MemoryEntityRepository<ContractCodeEntity>({
            primaryProperties: ['code'],
            uniqueKeys: [['name']],
            defaults: { value: null },
        }),
        assignments: new MemoryEntityRepository<ContractAssignmentEntity>({
            primaryProperties: ['accountId', 'roleId'],
            uniqueKeys: [['value']],
            defaults: { value: null },
            entity: 'assignment',
        }),
    }),
});
