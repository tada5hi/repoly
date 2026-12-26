/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import { randomUUID } from 'node:crypto';
import type { EntityRepositoryLockMode } from 'repoly';
import { EntityConflictError, EntityDeadlockError, EntityValidationError } from 'repoly';
import type { DataSource } from 'typeorm';
import { DriverError, isDatabaseLockConflictError, isRowLockSupported } from 'typeorm-extension';
import {
    afterEach,
    beforeEach,
    describe,
    expect,
    it,
} from 'vitest';
import { GroupEntity } from '../data/group';
import { MemberEntity } from '../data/member';
import { MemberRepository } from '../data/member-repository';
import { RecordEntity } from '../data/record';
import { RecordRepository } from '../data/record-repository';
import { TokenEntity } from '../data/token';
import { UserEntity } from '../data/user';
import { UserRepository } from '../data/user-repository';
import { createTestDataSource, databaseType } from '../data-source';
import { isRowLocked, waitForBlockedStatement } from '../lock';

describe('repository/module: transaction', () => {
    let dataSource: DataSource;
    let records: RecordRepository;
    let users: UserRepository;

    const store = (name = 'foo') => records.insert(records.create({
        name, 
        scopeId: 'a', 
        value: '0', 
    }));
    const names = async () => (await records.findManyBy({})).map((entity) => entity.name).sort();

    const increment = async (repository: RecordRepository, id: string) => {
        const entity = await repository.findOneBy({ id });

        await repository.save(repository.merge(entity!, { value: `${Number(entity!.value) + 1}` }));
    };

    beforeEach(async () => {
        dataSource = await createTestDataSource([
            GroupEntity,
            MemberEntity,
            RecordEntity,
            TokenEntity,
            UserEntity,
        ]);
        records = new RecordRepository(dataSource.getRepository(RecordEntity));
        users = new UserRepository(dataSource.getRepository(UserEntity));
    });

    afterEach(async () => {
        await dataSource.destroy();
    });

    describe.skipIf(isRowLockSupported(databaseType))('without row locks', () => {
        it('should undo every write when the callback throws', async () => {
            const error = new Error('foo');

            await expect(records.transaction(async (tx) => {
                expect(tx).not.toBe(records);
                expect(tx.manager.queryRunner?.isTransactionActive).toBe(true);

                await tx.insert(tx.create({ name: 'foo' }));

                throw error;
            })).rejects.toBe(error);

            expect(await names()).toEqual([]);
        });

        it('should take no lock, whatever the option', async () => {
            const { id } = await store();

            await records.transaction(async (tx) => {
                expect((await tx.findOneById(id))?.id).toBe(id);
            }, { lock: 'write' });
        });

        it('should join a transaction the repository did not open', async () => {
            const error = new Error('foo');

            await expect(dataSource.transaction(async () => {
                // the connection is shared: the open one is joined from any manager
                await records.transaction((tx) => tx.insert(tx.create({ name: 'inner' })));

                throw error;
            })).rejects.toBe(error);

            expect(await names()).toEqual([]);
        });

        it('should undo only the inner writes of a savepoint', async () => {
            const error = new Error('foo');

            await records.transaction(async (tx) => {
                await tx.insert(tx.create({ name: 'before' }));

                await expect(tx.transaction(async (nested) => {
                    await nested.insert(nested.create({ name: 'inner' }));

                    throw error;
                }, { join: false })).rejects.toBe(error);

                await tx.insert(tx.create({ name: 'after' }));
            });

            expect(await names()).toEqual(['after', 'before']);
        });

        it('should undo a completed savepoint with the outer transaction', async () => {
            const error = new Error('foo');

            await expect(records.transaction(async (tx) => {
                await tx.transaction((nested) => nested.insert(nested.create({ name: 'inner' })), { join: false });

                throw error;
            })).rejects.toBe(error);

            expect(await names()).toEqual([]);
        });

        it('should share the rollback of a transaction that runs in parallel', async () => {
            const error = new Error('foo');
            const joined = Promise.withResolvers<void>();

            const first = records.transaction(async (tx) => {
                await tx.insert(tx.create({ name: 'first' }));
                await joined.promise;

                throw error;
            });
            // not serialized by the caller: it joins the one the first opened
            const second = records.transaction((tx) => tx.insert(tx.create({ name: 'second' })));

            await expect(second).resolves.toMatchObject({ name: 'second' });
            joined.resolve();
            await expect(first).rejects.toBe(error);

            expect(await names()).toEqual([]);
        });
    });

    describe.skipIf(!isRowLockSupported(databaseType))('with row locks', () => {
        describe('lock', () => {
            it.each<EntityRepositoryLockMode>(['read', 'write', 'write-non-key'])('should lock the row a single-row read loads (%s)', async (lock) => {
                const { id } = await store();
                const other = await store('bar');

                await records.transaction(async (tx) => {
                    await tx.findOneBy({ id });

                    expect(await isRowLocked(dataSource, RecordEntity, id)).toBe(true);
                    expect(await isRowLocked(dataSource, RecordEntity, other.id)).toBe(false);

                    await tx.findOneById(other.id);

                    expect(await isRowLocked(dataSource, RecordEntity, other.id)).toBe(true);
                }, { lock });

                expect(await isRowLocked(dataSource, RecordEntity, id)).toBe(false);
            });

            it('should make a second writer wait and read what the first one stored', async () => {
                const { id } = await store();
                const order: string[] = [];
                let second: Promise<void> | undefined;

                const first = records.transaction(async (tx) => {
                    const entity = await tx.findOneBy({ id });

                    second = records.transaction(async (other) => {
                        await increment(other, id);
                        order.push('second');
                    }, { lock: 'write' });

                    await waitForBlockedStatement(dataSource);

                    await tx.save(tx.merge(entity!, { value: '1' }));
                    order.push('first');
                }, { lock: 'write' });

                try {
                    await first;
                } finally {
                    // the waiting one ends before the data source is destroyed
                    await second;
                }

                expect(order).toEqual(['first', 'second']);
                expect((await records.findOneById(id))?.value).toBe('2');
            });

            it('should lose no update of concurrent writers', async () => {
                const { id } = await store();

                await Promise.all(Array.from({ length: 5 }, () => records.transaction(
                    (tx) => increment(tx, id),
                    { lock: 'write-non-key' },
                )));

                expect((await records.findOneById(id))?.value).toBe('5');
            });

            it('should take no lock by default', async () => {
                const { id } = await store();

                await records.transaction(async (tx) => {
                    await tx.findOneBy({ id });

                    expect(await isRowLocked(dataSource, RecordEntity, id)).toBe(false);

                    // a second writer commits while the first one is open
                    await records.transaction((other) => increment(other, id));
                });

                expect((await records.findOneById(id))?.value).toBe('1');
            });

            it('should lock a row whose entity has an eager relation', async () => {
                const group = await dataSource.getRepository(GroupEntity).save({ name: 'staff' });
                const members = new MemberRepository(dataSource.getRepository(MemberEntity));
                const { id } = await members.save(members.create({ name: 'foo', group }));

                await members.transaction(async (tx) => {
                    const entity = await tx.findOneBy({ id });

                    expect(entity?.group).toEqual(group);
                    expect(await isRowLocked(dataSource, MemberEntity, id)).toBe(true);
                    expect(await isRowLocked(dataSource, GroupEntity, group.id)).toBe(false);
                }, { lock: 'write' });
            });
        });

        describe('insert of a row referencing the locked one', () => {
            const insertToken = (userId: string) => dataSource
                .getRepository(TokenEntity)
                .insert({ name: 'token', userId });

            it('should share the lock of a read, and answer a deadlock on it with an error of its own', async () => {
                const { id } = await store();
                const read = Array.from({ length: 2 }, () => Promise.withResolvers<void>());

                // both hold the lock, then both write
                const results = await Promise.allSettled(read.map((own, index) => records.transaction(async (tx) => {
                    await tx.findOneById(id);
                    own.resolve();
                    await read[1 - index]!.promise;
                    await tx.updateById(id, { value: `${index}` }, { load: false });
                }, { lock: 'read' })));

                expect(results.map((result) => result.status).sort()).toEqual(['fulfilled', 'rejected']);
                expect(results.find((result) => result.status === 'rejected')?.reason).toBeInstanceOf(EntityDeadlockError);
            });

            it.skipIf(databaseType !== 'postgres')('should not wait under write-non-key', async () => {
                const { id } = await users.insert(users.create({ name: 'foo' }));

                await users.transaction(async (tx) => {
                    await tx.findOneBy({ id });
                    await insertToken(id);

                    expect(await isRowLocked(dataSource, UserEntity, id)).toBe(true);
                }, { lock: 'write-non-key' });
            });

            it.skipIf(databaseType !== 'postgres')('should wait under update', async () => {
                const { id } = await users.insert(users.create({ name: 'foo' }));
                let isInserted = false;
                let insert: Promise<void> | undefined;

                const transaction = users.transaction(async (tx) => {
                    await tx.findOneBy({ id });

                    insert = insertToken(id).then(() => {
                        isInserted = true;
                    });

                    await waitForBlockedStatement(dataSource);
                    expect(isInserted).toBe(false);
                }, { lock: 'write' });

                try {
                    await transaction;
                } finally {
                    await insert;
                }

                expect(isInserted).toBe(true);
            });
        });

        describe('join', () => {
            it('should join the open transaction with the lock it asks for', async () => {
                const { id } = await store();

                await records.transaction(async (tx) => {
                    await tx.transaction((nested) => nested.findOneBy({ id }), { lock: 'write' });

                    // the lock belongs to the outer transaction
                    expect(await isRowLocked(dataSource, RecordEntity, id)).toBe(true);
                });
            });

            it.each([true, false])('should pass the lock of the outer transaction on (join: %s)', async (join) => {
                const { id } = await store();

                await records.transaction(async (tx) => {
                    await tx.transaction(async (nested) => {
                        await nested.findOneBy({ id });

                        expect(await isRowLocked(dataSource, RecordEntity, id)).toBe(true);
                    }, { join });
                }, { lock: 'write' });
            });

            it('should take no lock in a nested transaction that asks for none', async () => {
                const { id } = await store();

                await records.transaction(async (tx) => {
                    await tx.transaction((nested) => nested.findOneBy({ id }), { lock: 'none' });

                    expect(await isRowLocked(dataSource, RecordEntity, id)).toBe(false);
                }, { lock: 'write' });
            });

            it('should join a transaction the repository did not open', async () => {
                const error = new Error('foo');

                await expect(dataSource.transaction(async (manager) => {
                    const repository = new RecordRepository(manager.getRepository(RecordEntity));

                    await repository.transaction((tx) => tx.insert(tx.create({ name: 'inner' })), { join: true });

                    throw error;
                })).rejects.toBe(error);

                expect(await names()).toEqual([]);
            });

            it('should undo only the inner writes of a savepoint', async () => {
                const error = new Error('foo');

                await records.transaction(async (tx) => {
                    await tx.insert(tx.create({ name: 'before' }));

                    await expect(tx.transaction(async (nested) => {
                        await nested.insert(nested.create({ name: 'inner' }));

                        throw error;
                    }, { join: false })).rejects.toBe(error);

                    await tx.insert(tx.create({ name: 'after' }));
                });

                expect(await names()).toEqual(['after', 'before']);
            });

            it('should undo a completed savepoint with the outer transaction', async () => {
                const error = new Error('foo');

                await expect(records.transaction(async (tx) => {
                    await tx.transaction((nested) => nested.insert(nested.create({ name: 'inner' })), { join: false });

                    throw error;
                })).rejects.toBe(error);

                expect(await names()).toEqual([]);
            });

            it('should go on after a conflict in a savepoint', async () => {
                await store();

                await records.transaction(async (tx) => {
                    await expect(tx.transaction(
                        (nested) => nested.insert(nested.create({ name: 'foo', scopeId: 'a' })),
                        { join: false },
                    )).rejects.toBeInstanceOf(EntityConflictError);

                    await tx.insert(tx.create({ name: 'bar' }));
                });

                expect(await names()).toEqual(['bar', 'foo']);
            });
        });

        describe('failed statement', () => {
            it('should store nothing of a transaction whose callback swallows a deadlock and writes on', async () => {
                const { id } = await store();
                const read = Array.from({ length: 2 }, () => Promise.withResolvers<void>());

                const results = await Promise.allSettled(read.map((own, index) => records.transaction(async (tx) => {
                    await tx.findOneById(id);
                    own.resolve();
                    await read[1 - index]!.promise;

                    try {
                        await tx.updateById(id, { value: `${index}` }, { load: false });
                    } catch (e) {
                        expect(e).toBeInstanceOf(EntityDeadlockError);
                        await tx.insert(tx.create({ name: 'after' })).catch(() => undefined);
                    }
                }, { lock: 'read' })));

                const rejected = results.filter((result) => result.status === 'rejected');

                expect(rejected).toHaveLength(1);
                expect(isDatabaseLockConflictError(rejected[0]!.reason.cause)).toBe(true);
                expect(await names()).toEqual(['foo']);
            });

            it.skipIf(databaseType !== 'postgres')('should reject when the callback swallows an error that aborted the transaction', async () => {
                const transaction = records.transaction(async (tx) => {
                    await tx.insert(tx.create({ name: 'foo' }));
                    await tx.manager.query('SELECT * FROM missing').catch(() => undefined);
                });

                await expect(transaction).rejects.toBeInstanceOf(DriverError);
                await expect(transaction).rejects.toMatchObject({ cause: { code: '42P01' } });
                expect(await names()).toEqual([]);
            });

            it.skipIf(databaseType !== 'postgres')('should reject when the callback swallows a conflict', async () => {
                await store();

                const transaction = records.transaction(async (tx) => {
                    await tx.insert(tx.create({ name: 'a' }));

                    await expect(tx.insert(tx.create({ name: 'foo', scopeId: 'a' })))
                        .rejects.toBeInstanceOf(EntityConflictError);
                });

                await expect(transaction).rejects.toBeInstanceOf(DriverError);
                await expect(transaction).rejects.toMatchObject({ cause: { code: '23505' } });
                expect(await names()).toEqual(['foo']);
            });

            it.skipIf(databaseType !== 'postgres')('should store nothing when one of several parallel inserts conflicts', async () => {
                await store();

                const writes: Promise<unknown>[] = [];
                // pg warns once about queries queued on one client, which is what this case is about
                const warnings: Error[] = [];
                const capture = (warning: Error) => {
                    warnings.push(warning);
                };
                const listeners = process.listeners('warning');

                process.removeAllListeners('warning');
                process.on('warning', capture);

                try {
                    await expect(records.transaction((tx) => {
                        writes.push(
                            tx.insert(tx.create({ name: 'foo', scopeId: 'a' })),
                            tx.insert(tx.create({ name: 'b' })),
                            tx.insert(tx.create({ name: 'c' })),
                        );

                        return Promise.all(writes);
                    })).rejects.toBeInstanceOf(EntityConflictError);

                    // a write that outlived the transaction would have landed by now
                    await Promise.allSettled(writes);
                    // a warning is emitted on the next tick
                    await new Promise((resolve) => {
                        setImmediate(resolve); 
                    });
                } finally {
                    process.off('warning', capture);

                    for (const listener of listeners) {
                        process.on('warning', listener);
                    }
                }

                expect(warnings.map((warning) => warning.name)).toEqual(['DeprecationWarning']);
                expect(warnings[0]?.message).toMatch(/client\.query\(\) when the client is already executing a query/);
                expect(await names()).toEqual(['foo']);
            });
        });

        describe('checks', () => {
            it('should check the unique keys without waiting for a lock', async () => {
                const { id } = await store();

                await records.transaction(async (tx) => {
                    await tx.findOneBy({ id });

                    // another transaction reads past the lock
                    await records.transaction((other) => expect(other.checkUniqueness({ name: 'foo', scopeId: 'a' }))
                        .rejects.toBeInstanceOf(EntityConflictError));
                }, { lock: 'write' });
            });

            it('should look up a relation among its own writes', async () => {
                await users.transaction(async (tx) => {
                    const id = randomUUID();

                    await tx.manager.getRepository(GroupEntity).insert({ id, name: 'staff' });

                    const data: Partial<UserEntity> = { groupId: id };

                    await tx.validateRelations(data);

                    expect(data.group).toMatchObject({ id, name: 'staff' });
                    // the row is not committed: only the transaction has it
                    await expect(users.validateRelations({ groupId: id })).rejects.toBeInstanceOf(EntityValidationError);
                });
            });

            it('should check on the connection of the transaction', async () => {
                const size = 15;
                let open = 0;
                const full = Promise.withResolvers<void>();

                // the pool has 10 connections, all taken here: a check on another one would wait forever
                await Promise.all(Array.from({ length: size }, (_, index) => records.transaction(async (tx) => {
                    open += 1;

                    if (open === 10) {
                        full.resolve();
                    }

                    await full.promise;
                    await tx.checkUniqueness({ name: `name-${index}`, scopeId: 'a' });
                })));

                expect(open).toBe(size);
            });
        });
    });
});
