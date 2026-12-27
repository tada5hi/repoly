/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import type { ObjectLiteral } from 'repoly';
import { EntityConflictError, EntityRelationError } from 'repoly';
import {
    beforeEach,
    describe,
    expect,
    it,
} from 'vitest';
import type { MemoryEntityReference } from '../../src';
import { MemoryEntityRepository, MemoryStore } from '../../src';
import type { Job, Run } from '../data/store';
import { createRunStore } from '../data/store';

describe('src/store (references)', () => {
    let context: ReturnType<typeof createRunStore>;

    beforeEach(() => {
        context = createRunStore();
        context.runs.seed([{ id: 'r1', name: 'r1' }, { id: 'r2', name: 'r2' }]);
    });

    const expectRelation = async (promise: Promise<unknown>, relation: string, entity: string) => {
        const error = await promise.then(() => undefined, (e) => e);

        expect(error).toBeInstanceOf(EntityRelationError);
        expect(error.relation).toBe(relation);
        expect(error.message).toContain(entity);
    };

    describe('definition', () => {
        const define = (store: MemoryStore, entity: string, references: MemoryEntityReference[] = []) => (
            new MemoryEntityRepository<ObjectLiteral>({
                store, 
                entity, 
                references, 
            })
        );

        it('should refuse references without a store, and a store without the name of the entity', () => {
            expect(() => new MemoryEntityRepository<Job>({ references: context.jobOptions.references })).toThrow(TypeError);
            expect(() => new MemoryEntityRepository<Job>({ store: context.store })).toThrow(TypeError);
        });

        it('should share the rows of one name, and refuse another definition of it', () => {
            expect(new MemoryEntityRepository<Run>(context.runOptions).getAll()).toEqual(context.runs.getAll());
            expect(() => new MemoryEntityRepository<Run>({ ...context.runOptions, uniqueProperties: [] })).toThrow(TypeError);
            expect(() => new MemoryEntityRepository<Run>({ ...context.runOptions, references: [] })).toThrow(TypeError);
        });

        it('should refuse a reference to anything but a key, whichever entity comes first', () => {
            const reference = {
                relation: 'a', 
                properties: { aId: 'foo' }, 
                entity: 'a', 
            };
            const store = new MemoryStore();

            define(store, 'a');
            expect(() => define(store, 'b', [reference])).toThrow(TypeError);

            const reversed = new MemoryStore();

            define(reversed, 'b', [reference]);
            expect(() => define(reversed, 'a')).toThrow(TypeError);
        });

        it('should refuse a relation named after a property it stores', () => {
            expect(() => define(new MemoryStore(), 'b', [{
                relation: 'aId', 
                properties: { aId: 'id' }, 
                entity: 'a', 
            }]))
                .toThrow(TypeError);
        });

        it('should refuse to write a reference to an entity without a repository', () => {
            const repository = define(new MemoryStore(), 'b', [{
                relation: 'a', 
                properties: { aId: 'id' }, 
                entity: 'a', 
            }]);

            expect(repository.seed({ aId: null })).toBeDefined();
            expect(() => repository.seed({ aId: 'x' })).toThrow(TypeError);
        });
    });

    describe('write', () => {
        const refused = {
            id: 'j2', 
            name: 'j2', 
            runId: 'missing', 
        };
        const writes: [string, () => Promise<unknown>][] = [
            ['save (new)', () => context.jobs.save({ ...refused })],
            ['save (stored)', () => context.jobs.save({
                id: 'j1', 
                name: 'j1', 
                runId: 'missing', 
            })],
            ['insert', () => context.jobs.insert(refused)],
            ['saveMany', () => context.jobs.saveMany([{ id: 'j3', name: 'j3' }, { ...refused }])],
            ['updateById', () => context.jobs.updateById('j1', { runId: 'missing' })],
            ['upsert (new)', () => context.jobs.upsert(refused)],
            ['upsert (stored)', () => context.jobs.upsert({ ...refused, name: 'j1' }, { by: ['name'] })],
            ['upsertMany', () => context.jobs.upsertMany([{ id: 'j3', name: 'j3' }, refused])],
            ['seed', async () => context.jobs.seed(refused)],
            ['seed (many)', async () => context.jobs.seed([{ name: 'j3' }, refused])],
        ];

        it.each(writes)('should refuse a missing entity on %s and store nothing', async (_name, write) => {
            const row = context.jobs.seed({
                id: 'j1', 
                name: 'j1', 
                runId: 'r1', 
            });

            await expectRelation(write(), 'run', 'job');

            expect(context.jobs.getAll()).toEqual([row]);
        });

        it('should store a reference to a stored entity, and one that is unset', async () => {
            await context.jobs.insert({
                id: 'j1', 
                name: 'j1', 
                runId: 'r1', 
            });
            await context.jobs.insert({
                id: 'j2', 
                name: 'j2', 
                runId: null, 
            });
            await context.jobs.insert({ id: 'j3', name: 'j3' });
            await context.jobs.updateById('j1', { runId: 'r2' });

            expect(context.jobs.getAll().map((job) => job.runId)).toEqual(['r2', null, undefined]);
        });

        it('should complete the entity of a save only when it is stored', async () => {
            const entity = context.jobs.create({ name: 'j1', runId: 'missing' });

            await expectRelation(context.jobs.save(entity), 'run', 'job');

            expect(entity).toEqual({ name: 'j1', runId: 'missing' });
        });

        it('should accept a reference to itself, and to an entity of the same call', async () => {
            await context.runs.insert({
                id: 'own', 
                name: 'own', 
                parentId: 'own', 
            });
            await context.runs.saveMany([{
                id: 'c', 
                name: 'c', 
                parentId: 'd', 
            }, { id: 'd', name: 'd' }]);
            await context.runs.upsertMany([{
                id: 'e', 
                name: 'e', 
                parentId: 'f', 
            }, { id: 'f', name: 'f' }]);
            context.runs.seed([{
                id: 'g', 
                name: 'g', 
                parentId: 'h', 
            }, { id: 'h', name: 'h' }]);

            expect(context.runs.getAll()).toHaveLength(9);
        });

        it('should not store the object of a relation, nor take it in a patch', async () => {
            const run = context.runs.getAll()[0]!;

            await context.jobs.save({
                id: 'j1', 
                name: 'j1', 
                runId: 'r1', 
                run, 
            });

            expect(context.jobs.getAll()).toEqual([{
                id: 'j1', 
                name: 'j1', 
                runId: 'r1', 
            }]);
            await expect(context.jobs.updateById('j1', { run })).rejects.toThrow(TypeError);
        });

        it('should enforce a composite reference, and one to a unique key', async () => {
            type Member = {
                id: string, 
                accountId: string | null, 
                roleId: string | null, 
                runName?: string | null 
            };
            const { store, runs } = context;
            const assignments = new MemoryEntityRepository<{ accountId: string, roleId: string }>({
                store,
                entity: 'assignment',
                primaryProperties: ['accountId', 'roleId'],
            });
            const members = new MemoryEntityRepository<Member>({
                store,
                entity: 'member',
                references: [
                    {
                        relation: 'assignment', 
                        properties: { roleId: 'roleId', accountId: 'accountId' }, 
                        entity: 'assignment', 
                    },
                    {
                        relation: 'runByName', 
                        properties: { runName: 'name' }, 
                        entity: 'run', 
                    },
                ],
            });

            assignments.seed({ accountId: 'a', roleId: 'b' });

            await members.insert(members.create({
                accountId: 'a', 
                roleId: 'b', 
                runName: 'r1', 
            }));
            await members.insert(members.create({ accountId: 'x', roleId: null }));
            await expectRelation(members.insert(members.create({ accountId: 'b', roleId: 'a' })), 'assignment', 'member');
            await expectRelation(assignments.remove({ accountId: 'a', roleId: 'b' }), 'assignment', 'assignment');
            // a key that is referred to stays
            await expectRelation(runs.updateById('r1', { name: 'new' }), 'runByName', 'run');
            expect(await runs.updateById('r2', { name: 'new' })).toBe(true);
        });
    });

    describe('in a nested property', () => {
        type Step = {
            id: string, 
            source: { runId?: string | null } | null, 
            run?: Run 
        };

        const createSteps = (properties?: (keyof Step)[]) => new MemoryEntityRepository<Step>({
            store: context.store,
            entity: 'step',
            isId: () => true,
            properties,
            references: [{
                relation: 'run',
                properties: { 'source.runId': 'id' },
                entity: 'run',
            }],
        });

        it('should enforce it on a write and on the removal of what it names', async () => {
            const steps = createSteps();

            await expectRelation(steps.insert({ id: 's0', source: { runId: 'missing' } }), 'run', 'step');
            await steps.insert({ id: 's1', source: { runId: 'r1' } });
            await expectRelation(steps.updateById('s1', { source: { runId: 'missing' } }), 'run', 'step');
            await expectRelation(context.runs.removeById('r1'), 'run', 'step');

            await steps.updateById('s1', { source: { runId: 'r2' } });
            expect(await context.runs.removeById('r1')).toBe(true);
            await expectRelation(context.runs.removeById('r2'), 'run', 'step');
        });

        it('should not check it when it or what holds it is unset', async () => {
            const steps = createSteps();
            const rows: Step[] = [
                { id: 's1', source: null },
                { id: 's2', source: {} },
                { id: 's3', source: { runId: null } },
            ];

            await steps.saveMany(rows);
            expect(steps.getAll()).toEqual(rows);
        });

        it('should attach the entity in validateRelations', async () => {
            const steps = createSteps();
            const data: Partial<Step> = { source: { runId: 'r1' } };

            await steps.validateRelations(data);
            expect(data.run).toEqual({ id: 'r1', name: 'r1' });
            await expectRelation(steps.validateRelations({ source: { runId: 'missing' } }), 'run', 'step');
            await steps.validateRelations({ source: null });
        });

        it('should refuse a name that is none of the properties, and a relation that holds the path', () => {
            expect(() => createSteps(['id'])).toThrow(TypeError);
            expect(() => createSteps(['id', 'source'])).not.toThrow();
            expect(() => new MemoryEntityRepository<ObjectLiteral>({
                store: new MemoryStore(),
                entity: 'step',
                references: [{
                    relation: 'source',
                    properties: { 'source.runId': 'id' },
                    entity: 'run',
                }],
            })).toThrow(TypeError);
        });
    });

    describe('removal', () => {
        beforeEach(() => {
            context.jobs.seed({
                id: 'j1', 
                name: 'j1', 
                runId: 'r1', 
            });
        });

        const removals: [string, () => Promise<unknown>][] = [
            ['remove', () => context.runs.remove({ id: 'r1', name: 'r1' })],
            ['removeById', () => context.runs.removeById('r1')],
            ['removeById (load: false)', () => context.runs.removeById('r1', { load: false })],
            ['removeMany', () => context.runs.removeMany([{ id: 'r2', name: 'r2' }, { id: 'r1', name: 'r1' }])],
            ['removeManyBy', () => context.runs.removeManyBy({ id: ['r2', 'r1'] })],
            ['clear', async () => context.runs.clear()],
        ];

        it.each(removals)('should refuse the removal of a referenced entity on %s and keep every row', async (_name, remove) => {
            await expectRelation(remove(), 'run', 'run');

            expect(context.runs.getAll()).toHaveLength(2);
        });

        it('should remove it once nothing refers to it', async () => {
            await context.jobs.updateById('j1', { runId: null });

            expect(await context.runs.removeById('r1')).toBe(true);
        });

        it('should remove a parent and its child in one call, in any order', async () => {
            const { runs } = context;
            const seed = () => runs.seed([
                { id: 'p', name: 'p' },
                {
                    id: 'c', 
                    name: 'c', 
                    parentId: 'p', 
                },
                {
                    id: 'own', 
                    name: 'own', 
                    parentId: 'own', 
                },
            ]);

            const rows = seed();

            await expectRelation(runs.removeById('p'), 'parent', 'run');
            await runs.removeMany(rows);
            seed();
            expect(await runs.removeManyBy({ id: ['p', 'c', 'own'] })).toBe(3);
            seed();
            expect(await runs.removeById('own')).toBe(true);
        });

        it('should clear a repository alone, and the store with everything', () => {
            context.jobs.clear();
            context.runs.clear();
            expect(context.runs.getAll()).toEqual([]);

            context.runs.seed({ id: 'r1', name: 'r1' });
            context.jobs.seed({
                id: 'j1', 
                name: 'j1', 
                runId: 'r1', 
            });
            context.store.clear();
            expect([...context.runs.getAll(), ...context.jobs.getAll()]).toEqual([]);
        });
    });

    describe('many entities in an open transaction', () => {
        it('should keep nothing of a transaction that catches a refused call', async () => {
            const { runs } = context;

            await expectRelation(runs.transaction(async (tx) => {
                await tx.insert({ id: 'a', name: 'a' });
                await expectRelation(tx.saveMany([{
                    id: 'b', 
                    name: 'b', 
                    parentId: 'missing', 
                }]), 'parent', 'run');
            }), 'parent', 'run');

            expect(runs.getAll()).toHaveLength(2);
        });

        it('should go on after a refused call in a savepoint', async () => {
            const { runs } = context;

            await runs.transaction(async (tx) => {
                await expect(tx.transaction(
                    (nested) => nested.saveMany([{
                        id: 'a', 
                        name: 'a', 
                        parentId: 'missing', 
                    }, { id: 'b', name: 'r1' }]),
                    { join: false },
                )).rejects.toBeInstanceOf(EntityConflictError);
                await tx.insert({ id: 'c', name: 'c' });
            });

            expect(runs.getAll().map((run) => run.id)).toEqual(['r1', 'r2', 'c']);
        });
    });

    describe('validateRelations', () => {
        it('should attach a copy of the referenced entity', async () => {
            const data: Partial<Job> = { runId: 'r1' };

            await context.jobs.validateRelations(data);
            expect(data.run).toEqual({ id: 'r1', name: 'r1' });

            data.run!.name = 'changed';
            expect(context.runs.getAll()[0]!.name).toBe('r1');
        });

        it('should refuse a missing entity and leave an unset reference alone', async () => {
            await expectRelation(context.jobs.validateRelations({ runId: 'missing' }), 'run', 'job');

            const data: Partial<Job> = { runId: null };

            await context.jobs.validateRelations(data);
            await context.jobs.validateRelations({});
            expect(data).toEqual({ runId: null });
        });

        it('should run the handler after the references, also in a transaction, which sees its own writes', async () => {
            const { runs, jobs } = context;
            const seen: unknown[] = [];

            jobs.onValidateRelations((data) => {
                seen.push(data.run?.id);
            });

            await runs.transaction(async (tx) => {
                await tx.insert({ id: 'r3', name: 'r3' });
                await jobs.withTransaction(tx).validateRelations({ runId: 'r3' });
                await expectRelation(jobs.validateRelations({ runId: 'r3' }), 'run', 'job');
            });

            expect(seen).toEqual(['r3']);
        });
    });
});
