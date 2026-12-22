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
import { DrizzleEntityRepository } from '../../src';
import { createTestDatabase } from '../database';

defineEntityRepositoryContractSuite({
    name: 'drizzle',
    setup: async () => {
        const { db, teardown } = await createTestDatabase();

        return {
            repository: new DrizzleEntityRepository<ContractEntity>(db, {
                table: 'records',
                entity: 'record',
                scopeProperties: ['scopeId'],
            }),
            teardown,
        };
    },
});

defineEntityRepositoryPrimaryKeyContractSuite({
    name: 'drizzle',
    setup: async () => {
        const { db, teardown } = await createTestDatabase();

        return {
            codes: new DrizzleEntityRepository<ContractCodeEntity>(db, { table: 'codes', entity: 'code' }),
            assignments: new DrizzleEntityRepository<ContractAssignmentEntity>(db, { table: 'assignments', entity: 'assignment' }),
            teardown,
        };
    },
});
