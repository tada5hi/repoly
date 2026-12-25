/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */
// Upstream: tada5hi/typeorm-extension#1542 (runInTransaction, local until typeorm-extension ships it)
import type { EntityManager } from 'typeorm';
import { isRowLockSupported, readDatabaseErrorCode } from 'typeorm-extension';
import { isPostgresFamily } from './helpers';

const TRANSACTION_ABORTED_CODE = '25P02';

/**
 * Throw when a failed statement aborted the transaction. The database answers
 * its COMMIT with a rollback, which typeorm does not report.
 */
async function assertNotAborted(manager: EntityManager): Promise<void> {
    try {
        await manager.query('SELECT 1');
    } catch (e) {
        if (readDatabaseErrorCode(e) !== TRANSACTION_ABORTED_CODE) {
            throw e;
        }

        throw new Error(
            'The transaction is not committed: a statement of it failed, and the callback caught the error.',
            { cause: e },
        );
    }
}

/**
 * Run `fn` in a transaction, for a write of several statements. One that is
 * open on the manager is joined, or with `join` false nested as a savepoint,
 * which a throw rolls back alone. `fn` has to use the manager it is handed,
 * and to await its statements one by one.
 *
 * On postgres a transaction this function opened rejects when a statement of
 * it failed, also when `fn` caught the error.
 *
 * On a driver without row locks (better-sqlite3) none is opened: `fn` runs
 * on `manager` itself. A throw undoes nothing, unless a transaction is open
 * on the shared connection (a repository opens one there for `transaction`
 * and `saveMany`), which then covers the statements of `fn` and is rolled
 * back or committed by whoever opened it.
 */
export async function runInTransaction<O>(
    manager: EntityManager,
    fn: (manager: EntityManager) => Promise<O>,
    join: boolean = true,
): Promise<O> {
    // the driver shares one connection: a transaction would nest as a savepoint
    // in whatever else runs on it
    if (!isRowLockSupported(manager.dataSource)) {
        return fn(manager);
    }

    if (manager.queryRunner?.isTransactionActive) {
        // on an open transaction typeorm sets a savepoint
        return join ? fn(manager) : manager.transaction(fn);
    }

    return manager.transaction(async (transaction) => {
        const output = await fn(transaction);

        if (isPostgresFamily(transaction.dataSource.options.type)) {
            await assertNotAborted(transaction);
        }

        return output;
    });
}
