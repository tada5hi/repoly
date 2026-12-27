/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import { EntityConflictError } from 'repoly';
import type { DataSource, EntityManager } from 'typeorm';
import { DriverError, isRowLockSupported } from 'typeorm-extension';
import {
    afterEach,
    beforeEach,
    describe,
    expect,
    it,
} from 'vitest';
import { runInTransaction } from '../../src';
import { RecordEntity } from '../data/record';
import { RecordRepository } from '../data/record-repository';
import { createTestDataSource, databaseType } from '../data-source';

describe('transaction: runInTransaction', () => {
    let dataSource: DataSource;

    const insert = (manager: EntityManager, name: string) => manager.getRepository(RecordEntity).insert({ name });
    const names = async () => (await dataSource.getRepository(RecordEntity).find()).map((row) => row.name).sort();

    beforeEach(async () => {
        dataSource = await createTestDataSource([RecordEntity]);
    });

    afterEach(async () => {
        await dataSource.destroy();
    });

    it.skipIf(!isRowLockSupported(databaseType))('should store the writes and answer the result', async () => {
        const output = await runInTransaction(dataSource.manager, async (manager) => {
            await insert(manager, 'a');

            return 'done';
        });

        expect(output).toBe('done');
        expect(await names()).toEqual(['a']);
    });

    it.skipIf(isRowLockSupported(databaseType))('should refuse a driver without row locks, or run on the manager itself', async () => {
        await expect(runInTransaction(dataSource.manager, async () => undefined)).rejects.toBeInstanceOf(DriverError);

        await runInTransaction(dataSource.manager, async (manager) => {
            expect(manager).toBe(dataSource.manager);
        }, { strict: false });
    });

    // better-sqlite3 opens one on the promise that nothing else runs on its connection
    describe('with a bound repository', () => {
        const options = { serialized: true, abortOnFailure: true };
        const bind = (manager: EntityManager) => new RecordRepository(dataSource.getRepository(RecordEntity)).withManager(manager);
        const store = (repository: RecordRepository, name: string) => repository.insert(repository.create({ name, scopeId: 'x' }));

        it('should undo the writes when the callback throws', async () => {
            const error = new Error('foo');

            await expect(runInTransaction(dataSource, async (manager) => {
                await store(bind(manager), 'a');

                throw error;
            }, { serialized: true })).rejects.toBe(error);

            expect(await names()).toEqual([]);
        });

        it('should undo the writes when the callback catches a conflict', async () => {
            await store(bind(dataSource.manager), 'taken');

            await expect(runInTransaction(dataSource, async (manager) => {
                const repository = bind(manager);

                await store(repository, 'a');
                await expect(store(repository, 'taken')).rejects.toBeInstanceOf(EntityConflictError);
            }, options)).rejects.toBeInstanceOf(DriverError);

            expect(await names()).toEqual(['taken']);
        });

        it('should keep the writes when the conflict is one of a nested transaction', async () => {
            await store(bind(dataSource.manager), 'taken');

            await runInTransaction(dataSource, async (manager) => {
                const repository = bind(manager);

                await store(repository, 'a');
                await expect(repository.transaction((nested) => store(nested, 'taken'), { join: false }))
                    .rejects.toBeInstanceOf(EntityConflictError);
                await store(repository, 'b');
            }, options);

            expect(await names()).toEqual(['a', 'b', 'taken']);
        });
    });

    describe.skipIf(!isRowLockSupported(databaseType))('with row locks', () => {
        const error = new Error('foo');

        it('should undo the writes when the callback throws', async () => {
            await expect(runInTransaction(dataSource.manager, async (manager) => {
                await insert(manager, 'a');

                throw error;
            })).rejects.toBe(error);

            expect(await names()).toEqual([]);
        });

        it('should join the open transaction, or nest a savepoint', async () => {
            await runInTransaction(dataSource.manager, async (outer) => {
                await runInTransaction(outer, async (manager) => {
                    expect(manager).toBe(outer);

                    await insert(manager, 'joined');
                });

                await expect(runInTransaction(outer, async (manager) => {
                    await insert(manager, 'nested');

                    throw error;
                }, { join: false })).rejects.toBe(error);
            });

            expect(await names()).toEqual(['joined']);
        });

        it.skipIf(databaseType !== 'postgres')('should reject when the callback swallows the error of a statement', async () => {
            await expect(runInTransaction(dataSource.manager, async (manager) => {
                await manager.query('SELECT * FROM missing').catch(() => undefined);
            })).rejects.toBeInstanceOf(DriverError);
        });
    });
});
