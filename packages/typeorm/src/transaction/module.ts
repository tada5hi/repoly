/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import type { EntityManager } from 'typeorm';

/**
 * Run `fn` in a transaction. One that is open on the manager is joined, or
 * with `join: false` nested as a savepoint, which a throw rolls back alone.
 */
export async function runInTransaction<O>(
    manager: EntityManager,
    fn: (manager: EntityManager) => Promise<O>,
    join: boolean = true,
): Promise<O> {
    if (join && manager.queryRunner?.isTransactionActive) {
        return fn(manager);
    }

    return manager.transaction(fn);
}
