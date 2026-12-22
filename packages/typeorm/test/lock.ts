/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import type { DataSource, EntityTarget } from 'typeorm';
import { isDatabaseLockConflictError } from 'typeorm-extension';
import { vi } from 'vitest';

/** Whether another transaction holds a lock on the row, asked without waiting for it. */
export async function isRowLocked(
    dataSource: DataSource,
    target: EntityTarget<{ id: string }>,
    id: string,
): Promise<boolean> {
    try {
        await dataSource.transaction((manager) => manager.findOneOrFail(target, {
            where: { id },
            relationLoadStrategy: 'query',
            lock: { mode: 'pessimistic_write', onLocked: 'nowait' },
        }));

        return false;
    } catch (e) {
        if (isDatabaseLockConflictError(e)) {
            return true;
        }

        throw e;
    }
}

/** Resolves once the database reports a statement that waits for a lock. */
export async function waitForBlockedStatement(dataSource: DataSource): Promise<void> {
    const query = dataSource.options.type === 'postgres' ?
        'SELECT COUNT(*) AS total FROM pg_stat_activity WHERE datname = current_database() AND wait_event_type = \'Lock\'' :
        'SELECT COUNT(*) AS total FROM performance_schema.data_lock_waits';

    await vi.waitFor(async () => {
        const [row] = await dataSource.query(query);

        if (Number(row.total) === 0) {
            throw new Error('No statement waits for a lock.');
        }
    }, { timeout: 4_000, interval: 10 });
}
