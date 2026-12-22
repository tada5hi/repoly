/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import { is, sql } from 'drizzle-orm';
import { PgAsyncTransaction } from 'drizzle-orm/pg-core';
import { readErrorCode } from './helpers';
import type { DrizzleDatabase } from './types';

const TRANSACTION_ABORTED_CODE = '25P02';

/** Postgres answers the COMMIT of an aborted transaction with a rollback, and no error. */
async function assertNotAborted(db: DrizzleDatabase): Promise<void> {
    try {
        await db.execute(sql`select 1`);
    } catch (e) {
        if (readErrorCode(e) !== TRANSACTION_ABORTED_CODE) {
            throw e;
        }

        throw new Error(
            'The transaction is not committed: a statement of it failed, and the callback caught the error.',
            { cause: e },
        );
    }
}

/** Run `fn` in a transaction, or in the one `db` is. With `join` false that one gets a savepoint. */
export async function runInTransaction<O>(
    db: DrizzleDatabase,
    fn: (db: DrizzleDatabase) => Promise<O>,
    join: boolean = true,
): Promise<O> {
    if (is(db, PgAsyncTransaction)) {
        return join ? fn(db) : db.transaction(fn);
    }

    return db.transaction(async (transaction) => {
        const output = await fn(transaction);

        await assertNotAborted(transaction);

        return output;
    });
}
