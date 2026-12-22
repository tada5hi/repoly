/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */
import { AsyncLocalStorage } from 'node:async_hooks';
import type { EntityManager, QueryRunner } from 'typeorm';

/** The savepoints opened at one nesting level of a transaction, one after another. */
type SavepointLevel = {
    queryRunner: QueryRunner,
    tail: Promise<unknown>,
};

const levels = new WeakMap<QueryRunner, SavepointLevel>();
const storage = new AsyncLocalStorage<SavepointLevel>();

function resolveLevel(queryRunner: QueryRunner): SavepointLevel {
    const current = storage.getStore();

    if (current?.queryRunner === queryRunner) {
        return current;
    }

    let level = levels.get(queryRunner);

    if (!level) {
        level = { queryRunner, tail: Promise.resolve() };
        levels.set(queryRunner, level);
    }

    return level;
}

/**
 * Run `fn` in a savepoint of the transaction open on the query runner.
 *
 * Savepoints form a stack and typeorm names them by its depth, so two that
 * overlap (`Promise.all` in a callback) release each other: one waits for the
 * previous one of its level. One opened inside of `fn` has a level of its own,
 * waiting for the savepoint it runs in would never end.
 */
export async function runInSavepoint<O>(
    queryRunner: QueryRunner,
    fn: (manager: EntityManager) => Promise<O>,
): Promise<O> {
    const level = resolveLevel(queryRunner);
    const run = level.tail.then(() => storage.run(
        { queryRunner, tail: Promise.resolve() },
        () => queryRunner.manager.transaction(fn),
    ));

    level.tail = run.catch(() => undefined);

    return run;
}
