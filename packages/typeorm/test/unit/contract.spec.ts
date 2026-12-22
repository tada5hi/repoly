/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import { isRowLockSupported } from 'typeorm-extension';
import type { DataSourceOptions } from 'typeorm';
import { defineEntityRepositoryContractSuite } from '../../../core/test/contract';
import { RecordEntity } from '../data/record';
import { RecordRepository } from '../data/record-repository';
import { createTestDataSource } from '../data-source';

const type = (process.env.DB_TYPE || 'better-sqlite3') as DataSourceOptions['type'];

defineEntityRepositoryContractSuite({
    name: `typeorm (${type})`,
    setup: async () => {
        const dataSource = await createTestDataSource([RecordEntity]);

        return {
            repository: new RecordRepository(dataSource.getRepository(RecordEntity)),
            teardown: () => dataSource.destroy(),
        };
    },
    // without row locks a transaction is a passthrough
    capabilities: { rollback: isRowLockSupported(type) },
});
