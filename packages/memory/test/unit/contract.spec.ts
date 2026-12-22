/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import type { ContractEntity } from '../../../core/test/contract';
import { defineEntityRepositoryContractSuite } from '../../../core/test/contract';
import { MemoryEntityRepository } from '../../src';

defineEntityRepositoryContractSuite({
    name: 'memory',
    setup: async () => ({
        repository: new MemoryEntityRepository<ContractEntity>({
            defaults: { scopeId: null, value: null },
            scopeColumns: ['scopeId'],
            uniqueKeys: [['name', 'scopeId']],
        }),
    }),
});
