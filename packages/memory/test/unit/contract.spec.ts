/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import type { ContractAssignmentEntity, ContractCodeEntity, ContractEntity } from '@repoly/test-kit';
import {
    defineEntityRepositoryContractSuite,
    defineEntityRepositoryPrimaryKeyContractSuite,
} from '@repoly/test-kit';
import { MemoryEntityRepository, MemoryStore } from '../../src';

defineEntityRepositoryContractSuite({
    name: 'memory',
    setup: async () => ({
        repository: new MemoryEntityRepository<ContractEntity>({
            defaults: { scopeId: null, value: null },
            properties: ['id', 'name', 'scopeId', 'value'],
            scopeProperties: ['scopeId'],
            uniqueProperties: [['name', 'scopeId']],
        }),
    }),
});

defineEntityRepositoryPrimaryKeyContractSuite({
    name: 'memory',
    setup: async () => ({
        codes: new MemoryEntityRepository<ContractCodeEntity>({
            primaryProperties: ['code'],
            uniqueProperties: [['name']],
            defaults: { value: null },
        }),
        assignments: new MemoryEntityRepository<ContractAssignmentEntity>({
            primaryProperties: ['accountId', 'roleId'],
            uniqueProperties: [['value']],
            defaults: { value: null },
            entity: 'assignment',
        }),
    }),
});

for (const abortOnFailure of [false, true]) {
    defineEntityRepositoryContractSuite({
        name: `memory (store${abortOnFailure ? ', abortOnFailure' : ''})`,
        setup: async () => ({
            repository: new MemoryEntityRepository<ContractEntity>({
                store: new MemoryStore({ abortOnFailure }),
                entity: 'record',
                defaults: { scopeId: null, value: null },
                properties: ['id', 'name', 'scopeId', 'value'],
                scopeProperties: ['scopeId'],
                uniqueProperties: [['name', 'scopeId']],
            }),
        }),
    });
}

defineEntityRepositoryPrimaryKeyContractSuite({
    name: 'memory (store)',
    setup: async () => {
        const store = new MemoryStore();

        return {
            codes: new MemoryEntityRepository<ContractCodeEntity>({
                store,
                entity: 'code',
                primaryProperties: ['code'],
                uniqueProperties: [['name']],
                defaults: { value: null },
            }),
            assignments: new MemoryEntityRepository<ContractAssignmentEntity>({
                store,
                entity: 'assignment',
                primaryProperties: ['accountId', 'roleId'],
                uniqueProperties: [['value']],
                defaults: { value: null },
            }),
        };
    },
});
