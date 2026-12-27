/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import type { EntityRepositoryLockMode } from 'repoly';
import {
    EntityConflictError,
    EntityDeadlockError,
    EntityRelationError,
    EntityValidationError,
} from 'repoly';
import {
    beforeEach,
    describe,
    expect,
    it,
} from 'vitest';
import { MemoryEntityRepository, MemoryStore } from '../../src';
import type { MemoryEntityRepositoryOptions } from '../../src';
import type { Job, Run } from '../data/store';
import { createRunStore, isPending } from '../data/store';

type Repository = MemoryEntityRepository<Run>;

describe('src/store (transactions)', () => {
    let context: ReturnType<typeof createRunStore>;
    let runs: Repository;
    let jobs: MemoryEntityRepository<Job>;

    beforeEach(() => {
        context = createRunStore();
        ({ runs, jobs } = context);
        runs.seed([{ id: 'r1', name: 'r1' }, { id: 'r2', name: 'r2' }]);
    });

    /** Open a transaction that runs `step`, and stays open until `end` is called. */
    const open = async (step: (tx: Repository) => Promise<unknown>, lock?: EntityRepositoryLockMode) => {
        const gate = Promise.withResolvers<void>();
        const started = Promise.withResolvers<Repository>();
        const done = runs.transaction(async (tx) => {
            await step(tx);
            started.resolve(tx);
            await gate.promise;
        }, { lock });

        done.catch(started.reject);

        return {
            tx: await started.promise,
            commit: () => {
                gate.resolve();

                return done;
            },
            rollback: () => {
                gate.reject(new Error('rollback'));

                return done.catch(() => undefined);
            },
        };
    };

    const names = (repository: MemoryEntityRepository<any>) => repository.getAll().map((row) => row.name);

    describe('isolation', () => {
        it('should show the writes of a transaction to others once it commits', async () => {
            const { tx, commit } = await open(async (el) => {
                await el.insert({ id: 'r3', name: 'r3' });
                await el.updateById('r1', { name: 'new' });
                await el.removeById('r2');
            });

            expect(names(tx)).toEqual(['new', 'r3']);
            expect(names(runs)).toEqual(['r1', 'r2']);
            expect(await runs.findOneBy({ id: 'r1' })).toEqual({ id: 'r1', name: 'r1' });
            expect((await runs.findMany()).meta.total).toBe(2);

            await commit();

            expect(names(runs)).toEqual(['new', 'r3']);
        });

        it('should read what others committed meanwhile', async () => {
            const { tx, commit } = await open(async () => undefined);

            await runs.updateById('r1', { name: 'new' });

            expect((await tx.findOneById('r1'))?.name).toBe('new');
            await commit();
        });

        it('should cover every repository of the store', async () => {
            await runs.transaction(async (tx) => {
                await tx.insert({ id: 'r3', name: 'r3' });
                await jobs.withTransaction(tx).insert({
                    id: 'j1', 
                    name: 'j1', 
                    runId: 'r3', 
                });
            });
            expect(names(jobs)).toEqual(['j1']);

            await expect(runs.transaction(async (tx) => {
                await jobs.withTransaction(tx).removeById('j1');
                await tx.removeById('r3');

                throw new Error('foo');
            })).rejects.toThrow('foo');

            expect(names(runs)).toEqual(['r1', 'r2', 'r3']);
            expect(names(jobs)).toEqual(['j1']);
        });
    });

    describe('writes', () => {
        it('should wait for the lock of a row, and read it again', async () => {
            const { commit } = await open((tx) => tx.updateById('r1', { name: 'new' }));
            const write = runs.save({ id: 'r1', parentId: 'r2' } as Run);

            expect(await isPending(write)).toBe(true);
            await commit();
            await write;

            expect(runs.getAll()[0]).toEqual({
                id: 'r1', 
                name: 'new', 
                parentId: 'r2', 
            });
        });

        it('should evaluate a condition again after waiting', async () => {
            const { commit } = await open((tx) => tx.updateById('r1', { name: 'new' }));
            const removal = runs.removeManyBy({ name: ['r1', 'r2'] });

            expect(await isPending(removal)).toBe(true);
            await commit();

            expect(await removal).toBe(1);
            expect(names(runs)).toEqual(['new']);
        });

        it('should refuse the second of two concurrent inserts of one unique key', async () => {
            const insert = (id: string) => runs.transaction(async (tx) => {
                await tx.insert({ id, name: 'same' });
                await tx.findOneById(id);
            });
            const results = await Promise.allSettled([insert('a'), insert('b')]);

            expect(results[0]!.status).toBe('fulfilled');
            expect(results[1]).toMatchObject({ status: 'rejected', reason: expect.any(EntityConflictError) });
        });

        it('should insert a unique key when the transaction that held it rolls back', async () => {
            const { rollback } = await open((tx) => tx.insert({ id: 'a', name: 'same' }));
            const insert = runs.insert({ id: 'b', name: 'same' });

            expect(await isPending(insert)).toBe(true);
            await rollback();

            expect((await insert).id).toBe('b');
        });

        it('should wait for the removal that frees a unique key', async () => {
            const { commit } = await open((tx) => tx.removeById('r1'));
            const insert = runs.insert({ id: 'b', name: 'r1' });

            expect(await isPending(insert)).toBe(true);
            await commit();
            await insert;

            expect(names(runs)).toEqual(['r2', 'r1']);
        });

        it('should insert once and then replace with concurrent upserts of one key', async () => {
            await Promise.all(['a', 'b', 'c'].map((id) => runs.upsert({ id, name: 'same' }, { by: ['name'] })));

            expect(runs.getAll().filter((run) => run.name === 'same')).toEqual([{ id: 'a', name: 'same' }]);
        });

        it('should answer true for one of several removals', async () => {
            const results = await Promise.all([runs.removeById('r1'), runs.removeById('r1')]);

            expect(results).toEqual([true, false]);
        });

        it('should refuse a synchronous write that would have to wait', async () => {
            const { commit } = await open((tx) => tx.insert({ id: 'a', name: 'same' }));

            expect(() => runs.seed({ id: 'b', name: 'same' })).toThrow('locked by an open transaction');
            expect(() => context.store.clear()).toThrow('transaction is open');
            await commit();
            context.store.clear();
        });
    });

    describe('references', () => {
        it('should wait for the removal of the entity a write refers to', async () => {
            const { commit } = await open((tx) => tx.removeById('r1'));
            const insert = jobs.insert({
                id: 'j1', 
                name: 'j1', 
                runId: 'r1', 
            });

            insert.catch(() => undefined);
            expect(await isPending(insert)).toBe(true);
            await commit();

            await expect(insert).rejects.toBeInstanceOf(EntityRelationError);
        });

        it('should wait for an open reference to the entity it removes', async () => {
            const { commit } = await open((tx) => jobs.withTransaction(tx).insert({
                id: 'j1', 
                name: 'j1', 
                runId: 'r1', 
            }));
            const removal = runs.removeById('r1');

            removal.catch(() => undefined);
            expect(await isPending(removal)).toBe(true);
            // no key of it changes
            expect(await runs.updateById('r1', { parentId: 'r2' })).toBe(true);
            await commit();

            await expect(removal).rejects.toBeInstanceOf(EntityRelationError);
        });

        it('should wait for the removal of what refers to the entity it removes', async () => {
            jobs.seed({
                id: 'j1', 
                name: 'j1', 
                runId: 'r1', 
            });

            const { commit } = await open((tx) => jobs.withTransaction(tx).removeById('j1'));
            const removal = runs.removeById('r1');

            expect(await isPending(removal)).toBe(true);
            await commit();

            expect(await removal).toBe(true);
        });
    });

    describe('lock', () => {
        const modes: EntityRepositoryLockMode[] = ['none', 'read', 'write-non-key', 'write'];
        const free: Record<string, EntityRepositoryLockMode[]> = {
            none: modes,
            read: ['none', 'read'],
            'write-non-key': ['none'],
            write: ['none'],
        };
        const cases = modes.flatMap((held) => modes.map((wanted) => ({
            held, 
            wanted, 
            waits: !free[held]!.includes(wanted), 
        })));

        it.each(cases)('should let $wanted wait for $held: $waits', async ({
            held, 
            wanted, 
            waits, 
        }) => {
            const { commit } = await open((tx) => tx.findOneById('r1'), held);
            const read = runs.transaction((tx) => tx.findOneBy({ name: 'r1' }), { lock: wanted });

            expect(await isPending(read)).toBe(waits);
            await commit();

            expect((await read)?.id).toBe('r1');
        });

        it.each([
            {
                lock: 'none', 
                update: false, 
                refer: false, 
            },
            {
                lock: 'read', 
                update: true, 
                refer: false, 
            },
            {
                lock: 'write-non-key', 
                update: true, 
                refer: false, 
            },
            {
                lock: 'write', 
                update: true, 
                refer: true, 
            },
        ] as const)('should let an update ($update) and a reference ($refer) wait for $lock', async ({
            lock, 
            update, 
            refer, 
        }) => {
            const { commit } = await open((tx) => tx.findOneById('r1'), lock);
            const write = runs.updateById('r1', { parentId: 'r2' });
            const insert = jobs.insert({
                id: 'j1', 
                name: 'j1', 
                runId: 'r1', 
            });

            expect([await isPending(write), await isPending(insert)]).toEqual([update, refer]);
            await commit();
            await Promise.all([write, insert]);
        });

        it('should answer the row as it is after waiting, or none that matches no more', async () => {
            const { commit } = await open((tx) => tx.updateById('r1', { name: 'new' }));
            const byId = runs.transaction((tx) => tx.findOneById('r1'), { lock: 'read' });
            const byName = runs.transaction((tx) => tx.findOneBy({ name: 'r1' }), { lock: 'read' });

            expect(await isPending(byId)).toBe(true);
            await commit();

            expect((await byId)?.name).toBe('new');
            expect(await byName).toBeNull();
        });

        it('should be taken by a nested transaction and a bound repository, not by a lookup by name', async () => {
            jobs.seed({ id: 'j1', name: 'j1' });

            const { commit } = await open(async (tx) => {
                await tx.findOneByName('r2');
                await tx.transaction((nested) => nested.findOneById('r1'));
                await jobs.withTransaction(tx).findOneById('j1');
            }, 'write');
            const first = runs.updateById('r1', { parentId: null });
            const job = jobs.updateById('j1', { runId: null });

            expect(await runs.updateById('r2', { parentId: null })).toBe(true);
            expect([await isPending(first), await isPending(job)]).toEqual([true, true]);
            await commit();
            await Promise.all([first, job]);
        });
    });

    describe('deadlock', () => {
        /** Each run does its first step, waits until all did, then its second. */
        const cross = (steps: [(tx: Repository) => Promise<unknown>, (tx: Repository) => Promise<unknown>][]) => {
            const gates = steps.map(() => Promise.withResolvers<void>());

            return Promise.allSettled(steps.map(([first, second], index) => runs.transaction(async (tx) => {
                await first(tx);
                gates[index]!.resolve();
                await Promise.all(gates.map((gate) => gate.promise));
                await second(tx);
            })));
        };
        const expectOneDeadlock = (results: PromiseSettledResult<unknown>[]) => {
            const failed = results.filter((result) => result.status === 'rejected');

            expect(failed).toHaveLength(1);
            expect(failed[0]!.reason).toBeInstanceOf(EntityDeadlockError);
        };

        it('should give up one of two transactions that write two repositories in opposite order', async () => {
            jobs.seed({ id: 'j1', name: 'j1' });

            const writeRun = (name: string) => (tx: Repository) => tx.updateById('r1', { name });
            const writeJob = (name: string) => (tx: Repository) => jobs.withTransaction(tx).updateById('j1', { name });

            expectOneDeadlock(await cross([
                [writeRun('a'), writeJob('a')],
                [writeJob('b'), writeRun('b')],
            ]));

            const [run] = names(runs);

            expect(['a', 'b']).toContain(run);
            expect(names(jobs)).toEqual([run]);
        });

        it('should give up one of two transactions that write what both read', async () => {
            const read = (tx: Repository) => tx.transaction((el) => el.findOneById('r1'), { lock: 'read' });
            const write = (name: string) => (tx: Repository) => tx.updateById('r1', { name });

            expectOneDeadlock(await cross([[read, write('a')], [read, write('b')]]));
        });

        it('should find a cycle of three', async () => {
            runs.seed({ id: 'r3', name: 'r3' });

            const write = (id: string) => (tx: Repository) => tx.updateById(id, { parentId: null });

            expectOneDeadlock(await cross([
                [write('r1'), write('r2')],
                [write('r2'), write('r3')],
                [write('r3'), write('r1')],
            ]));
        });

        it('should find a cycle through parallel calls of one transaction', async () => {
            runs.seed({ id: 'r3', name: 'r3' });

            const write = (id: string) => (tx: Repository) => tx.updateById(id, { parentId: null });

            expectOneDeadlock(await cross([
                [write('r1'), (tx) => Promise.all([write('r3')(tx), write('r2')(tx)])],
                [write('r2'), write('r1')],
            ]));
        });

        it('should find a cycle a granted lock closes while a parallel call waits', async () => {
            const reader = await open((tx) => tx.findOneById('r1'), 'read');
            const writer = await open((tx) => tx.updateById('r2', { parentId: null }));
            const both = await open(async () => undefined, 'read');

            // the writer waits for the reader, and the other one for the writer
            const write = writer.tx.updateById('r1', { parentId: null });
            const read = both.tx.findOneById('r2');

            read.catch(() => undefined);
            expect([await isPending(write), await isPending(read)]).toEqual([true, true]);

            // free beside the reader, but the writer waits for this lock as well
            await expect(both.tx.findOneById('r1')).rejects.toBeInstanceOf(EntityDeadlockError);
            await expect(read).rejects.toBeInstanceOf(EntityDeadlockError);
            await expect(both.commit()).rejects.toBeInstanceOf(EntityDeadlockError);
            await reader.commit();
            expect(await write).toBe(true);
            await writer.commit();
        });

        it('should reject the transaction and its later calls when the callback catches the error', async () => {
            const other = await open((tx) => tx.updateById('r2', { parentId: null }));
            const errors: unknown[] = [];
            const collect = (e: unknown) => {
                errors.push(e);
            };
            const result = runs.transaction(async (tx) => {
                await tx.updateById('r1', { name: 'lost' });

                const blocked = other.tx.updateById('r1', { parentId: null });

                await isPending(blocked);
                await tx.updateById('r2', { name: 'lost' }).catch(collect);
                await tx.findManyBy({}).catch(collect);
                await tx.insert({ id: 'x', name: 'x' }).catch(collect);
                await tx.transaction(async () => undefined, { join: false }).catch(collect);
            });

            await expect(result).rejects.toBeInstanceOf(EntityDeadlockError);
            expect(errors).toHaveLength(4);
            expect(new Set(errors).size).toBe(1);
            await other.commit();
            expect(names(runs)).toEqual(['r1', 'r2']);
        });
    });

    describe('nested transactions', () => {
        it('should undo the writes of a savepoint alone, in every repository', async () => {
            await runs.transaction(async (tx) => {
                await tx.updateById('r1', { name: 'outer' });
                await expect(tx.transaction(async (nested) => {
                    await nested.updateById('r1', { name: 'inner' });
                    await nested.removeById('r2');
                    await jobs.withTransaction(nested).insert({ id: 'j1', name: 'j1' });

                    throw new Error('foo');
                }, { join: false })).rejects.toThrow('foo');
                expect(names(tx)).toEqual(['outer', 'r2']);

                await tx.transaction((nested) => nested.insert({ id: 'r3', name: 'r3' }), { join: false });
            });

            expect(names(runs)).toEqual(['outer', 'r2', 'r3']);
            expect(names(jobs)).toEqual([]);
        });
    });

    describe('abortOnFailure', () => {
        type Context = ReturnType<typeof createRunStore>;
        type Repository = Context['jobs'];

        const failures: [string, (jobs: Repository) => Promise<unknown>][] = [
            ['a conflict', (jobs) => jobs.insert({ id: 'x', name: 'taken' })],
            ['a missing reference', (jobs) => jobs.insert({
                id: 'x', 
                name: 'x', 
                runId: 'missing', 
            })],
            ['a refused update', (jobs) => jobs.updateById('b', { name: 'taken' })],
            ['a refused seed', async (jobs) => jobs.seed({ id: 'x', name: 'taken' })],
        ];
        let aborting: Context;

        beforeEach(() => {
            aborting = createRunStore({ abortOnFailure: true });
            aborting.jobs.seed([{ id: 'a', name: 'taken' }, { id: 'b', name: 'b' }]);
        });

        it.each(failures)('should refuse later calls and the commit after %s the callback caught', async (_name, fail) => {
            const { jobs, runs } = aborting;
            let error: unknown;
            let isResolved = false;

            const transaction = jobs.transaction(async (tx) => {
                const boundRuns = runs.withTransaction(tx);

                await tx.insert({ id: 'c', name: 'c' });

                error = await fail(tx).then(() => undefined, (e) => e);

                await expect(tx.insert({ id: 'd', name: 'd' })).rejects.toBe(error);
                await expect(tx.findOneById('a')).rejects.toBe(error);
                await expect(boundRuns.insert({ id: 'r', name: 'r' })).rejects.toBe(error);

                isResolved = true;
            });

            await expect(transaction).rejects.toSatisfy((e) => !!e && e === error);
            // the commit was refused, not the callback
            expect(isResolved).toBe(true);
            expect(jobs.getAll().map(({ id }) => id)).toEqual(['a', 'b']);
            expect(runs.getAll()).toEqual([]);
        });

        it('should count a synchronous write that can not wait for a lock', async () => {
            const { jobs } = aborting;
            const { promise, resolve } = Promise.withResolvers<void>();
            const holder = jobs.transaction(async (tx) => {
                await tx.insert({ id: 'h', name: 'held' });
                await promise;
            });

            await expect(jobs.transaction(async (tx) => {
                expect(() => tx.seed({ id: 'x', name: 'held' })).toThrow('can not wait');
            })).rejects.toThrow('can not wait');

            resolve();
            await holder;
            expect(jobs.getAll().map(({ id }) => id)).toEqual(['a', 'b', 'h']);
        });

        it('should confine the failure to a nested transaction', async () => {
            const { jobs } = aborting;

            await jobs.transaction(async (tx) => {
                await tx.insert({ id: 'c', name: 'c' });

                await expect(tx.transaction(async (nested) => {
                    await nested.insert({ id: 'd', name: 'd' });
                    await nested.insert({ id: 'x', name: 'taken' }).catch(() => undefined);
                }, { join: false })).rejects.toBeInstanceOf(EntityConflictError);

                await tx.insert({ id: 'e', name: 'e' });
            });

            expect(jobs.getAll().map(({ id }) => id)).toEqual(['a', 'b', 'c', 'e']);
        });

        it('should go on after waiting for a lock, and after a check that writes nothing', async () => {
            const { jobs } = aborting;
            const { promise, resolve } = Promise.withResolvers<void>();
            const first = jobs.transaction(async (tx) => {
                await tx.updateById('b', { name: 'first' });
                await promise;
            });
            const second = jobs.transaction(async (tx) => {
                await expect(tx.checkUniqueness({ name: 'taken' })).rejects.toBeInstanceOf(EntityConflictError);
                await tx.updateById('b', { name: 'second' });
            });

            expect(await isPending(second)).toBe(true);
            resolve();
            await Promise.all([first, second]);

            expect((await jobs.findOneById('b'))?.name).toBe('second');
        });
    });

    describe('bound repositories', () => {
        it('should be refused once the transaction or the savepoint has ended', async () => {
            let bound: Repository | undefined;
            let boundJobs: MemoryEntityRepository<Job> | undefined;

            await runs.transaction(async (tx) => {
                bound = tx;
                boundJobs = jobs.withTransaction(tx);

                let nested: Repository | undefined;

                await tx.transaction(async (el) => {
                    nested = el;
                }, { join: false });
                await expect(nested!.insert({ id: 'x', name: 'x' })).rejects.toThrow('has ended');
            });

            await expect(bound!.insert({ id: 'x', name: 'x' })).rejects.toThrow('has ended');
            await expect(bound!.findManyBy({})).rejects.toThrow('has ended');
            await expect(bound!.transaction(async () => undefined)).rejects.toThrow('has ended');
            await expect(boundJobs!.save({ id: 'x', name: 'x' })).rejects.toThrow('has ended');
            expect(() => bound!.seed({ id: 'x', name: 'x' })).toThrow('has ended');
            expect(() => jobs.withTransaction(bound!)).toThrow('has ended');
            expect(names(runs)).toEqual(['r1', 'r2']);
        });

        it('should refuse to join anything but a transaction of the same store', async () => {
            const other = createRunStore();
            const single = new MemoryEntityRepository<Run>();

            expect(() => jobs.withTransaction(runs)).toThrow(TypeError);
            await runs.transaction(async (tx) => {
                expect(() => other.jobs.withTransaction(tx)).toThrow(TypeError);
                expect(() => single.withTransaction(tx)).toThrow(TypeError);
            });
        });

        it('should keep the class, the fields and the dependencies of a subclass, and bind beforeRemove', async () => {
            class RunRepository extends MemoryEntityRepository<Run> {
                readonly removed: string[] = [];

                constructor(private readonly dependants: MemoryEntityRepository<Job>, options: MemoryEntityRepositoryOptions<Run>) {
                    super(options);
                }

                protected override async beforeRemove(run: Run): Promise<void> {
                    this.removed.push(run.id);
                    await this.dependants.withTransaction(this).removeManyBy({ runId: run.id });

                    if (run.name === 'locked') {
                        throw new Error('locked');
                    }
                }
            }

            const repository = new RunRepository(jobs, context.runOptions);

            jobs.seed([{
                id: 'j1', 
                name: 'j1', 
                runId: 'r1', 
            }, {
                id: 'j2', 
                name: 'j2', 
                runId: 'r2', 
            }]);

            await repository.transaction(async (tx) => {
                expect(tx).toBeInstanceOf(RunRepository);
                expect(await tx.removeById('r1')).toBe(true);
            });
            expect(names(jobs)).toEqual(['j2']);

            await repository.updateById('r2', { name: 'locked' });
            await expect(repository.removeById('r2')).rejects.toThrow('locked');
            await expect(repository.removeManyBy({ id: 'r2' })).rejects.toThrow('locked');
            expect(names(jobs)).toEqual(['j2']);
            expect(names(repository)).toEqual(['locked']);

            await repository.updateById('r2', { name: 'free' });
            expect(await Promise.all([repository.removeById('r2'), repository.removeById('r2')])).toEqual([true, false]);
            expect(repository.removed).toEqual(['r1', 'r2', 'r2', 'r2']);
        });
    });

    it('should put a row that is removed and inserted again behind the others, also after a rollback', async () => {
        const order = () => runs.getAll().map(({ id }) => id);

        await runs.transaction(async (tx) => {
            await tx.removeById('r1');
            await tx.insert({ id: 'r3', name: 'r3' });
            await tx.insert({ id: 'r1', name: 'r1' });
            await tx.insert({ id: 'r4', name: 'r4' });

            await expect(tx.transaction(async (nested) => {
                await nested.removeById('r1');
                await nested.insert({ id: 'r1', name: 'r1' });

                throw new Error('undo');
            }, { join: false })).rejects.toThrow('undo');

            await tx.updateById('r3', { name: 'updated' });
            expect(tx.getAll().map(({ id }) => id)).toEqual(['r2', 'r3', 'r1', 'r4']);
        });

        expect(order()).toEqual(['r2', 'r3', 'r1', 'r4']);
    });

    it('should not count a call an ended savepoint left behind as a wait of the transaction', async () => {
        const other = await open((tx) => tx.updateById('r2', { name: 'other' }));
        let isOtherBlocked: Promise<unknown> | undefined;

        await runs.transaction(async (tx) => {
            await tx.updateById('r1', { name: 'mine' });

            await expect(tx.transaction(async (nested) => {
                nested.updateById('r2', { name: 'left behind' }).catch(() => undefined);
                await isPending(Promise.resolve());

                throw new Error('undo');
            }, { join: false })).rejects.toThrow('undo');

            // no cycle: the transaction waits for nothing any more
            isOtherBlocked = other.tx.updateById('r1', { name: 'other too' });
            isOtherBlocked.catch(() => undefined);
            expect(await isPending(isOtherBlocked)).toBe(true);
        });

        expect(await isOtherBlocked).toBe(true);
        await other.commit();
        expect(runs.getAll().map(({ name }) => name)).toEqual(['other too', 'other']);
    });

    describe('keys', () => {
        it('should refuse an entity without a primary property', () => {
            expect(() => new MemoryEntityRepository({
                store: new MemoryStore(),
                entity: 'log',
                primaryProperties: [],
            })).toThrow(TypeError);
        });

        it('should tell undefined and null inside of a structured key apart', async () => {
            const repository = new MemoryEntityRepository<{ id: unknown[] }>({ store: new MemoryStore(), entity: 'list' });

            await repository.insert({ id: [null] });
            await repository.insert({ id: [undefined] });

            expect(repository.getAll()).toEqual([{ id: [null] }, { id: [undefined] }]);
        });

        it('should refuse a row without its key at once, also while another transaction caught the same', async () => {
            const repository = new MemoryEntityRepository<{ a: string, b?: string }>({
                store: new MemoryStore(),
                entity: 'pair',
                primaryProperties: ['a', 'b'],
            });

            await repository.transaction(async (tx) => {
                await expect(tx.insert({ a: 'x' })).rejects.toThrow(EntityValidationError);
                await expect(repository.insert({ a: 'y' })).rejects.toThrow(EntityValidationError);
            });
        });
    });
});
