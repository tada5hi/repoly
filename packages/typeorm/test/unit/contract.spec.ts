/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import { isRowLockSupported } from 'typeorm-extension';
import {
    defineEntityRepositoryContractSuite,
    defineEntityRepositoryPrimaryKeyContractSuite,
} from '../../../core/test/contract';
import { AssignmentEntity } from '../data/assignment';
import { AssignmentRepository } from '../data/assignment-repository';
import { CodeEntity } from '../data/code';
import { CodeRepository } from '../data/code-repository';
import { RecordEntity } from '../data/record';
import { RecordRepository } from '../data/record-repository';
import { createTestDataSource, databaseType } from '../data-source';

defineEntityRepositoryContractSuite({
    name: `typeorm (${databaseType})`,
    setup: async () => {
        const dataSource = await createTestDataSource([RecordEntity]);

        return {
            repository: new RecordRepository(dataSource.getRepository(RecordEntity)),
            teardown: () => dataSource.destroy(),
        };
    },
    // without row locks a transaction is a passthrough
    capabilities: { rollback: isRowLockSupported(databaseType) },
});

defineEntityRepositoryPrimaryKeyContractSuite({
    name: `typeorm (${databaseType})`,
    setup: async () => {
        const dataSource = await createTestDataSource([CodeEntity, AssignmentEntity]);

        return {
            codes: new CodeRepository(dataSource.getRepository(CodeEntity)),
            assignments: new AssignmentRepository(dataSource.getRepository(AssignmentEntity)),
            teardown: () => dataSource.destroy(),
        };
    },
});
