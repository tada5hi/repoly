/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */
import type { EntityManager } from 'typeorm';
import { readDatabaseErrorCode } from 'typeorm-extension';
import { isPostgresFamily } from './helpers';
import { runInSavepoint } from './savepoint';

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
 * Run `fn` in a transaction. One that is open on the manager is joined, or
 * with `join: false` nested as a savepoint, which a throw rolls back alone.
 */
export async function runInTransaction<O>(
    manager: EntityManager,
    fn: (manager: EntityManager) => Promise<O>,
    join: boolean = true,
): Promise<O> {
    if (manager.queryRunner?.isTransactionActive) {
        return join ? fn(manager) : runInSavepoint(manager.queryRunner, fn);
    }

    return manager.transaction(async (transaction) => {
        const output = await fn(transaction);

        if (isPostgresFamily(transaction.dataSource.options.type)) {
            await assertNotAborted(transaction);
        }

        return output;
    });
}

/**
 * Run a write so that its failure leaves an open transaction usable: in a
 * savepoint where a failed statement aborts the transaction, else as it is.
 */
export async function runWrite<O>(manager: EntityManager, write: () => Promise<O>): Promise<O> {
    const { queryRunner } = manager;

    return queryRunner?.isTransactionActive && isPostgresFamily(manager.dataSource.options.type) ?
        runInSavepoint(queryRunner, write) :
        write();
}
