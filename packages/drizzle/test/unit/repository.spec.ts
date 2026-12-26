/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import { randomUUID } from 'node:crypto';
import { eq } from '@rapiq/core';
import type { EntityRepositoryLockMode } from 'repoly';
import {
    EntityConflictError,
    EntityDeadlockError,
    EntityRelationError,
    EntityValidationError,
} from 'repoly';
import { sql } from 'drizzle-orm';
import {
    afterEach,
    beforeEach,
    describe,
    expect,
    it,
    vi,
} from 'vitest';
import { DrizzleEntityRepository } from '../../src';
import { readErrorCode } from '../../src/repository/helpers';
import type { TestDatabase } from '../database';
import type { Group } from '../data/group-repository';
import { RenamingRepository } from '../data/renaming-repository';
import { GroupRepository } from '../data/group-repository';
import * as schema from '../data/schema';
import { createTestDatabase, isServer } from '../database';

type Member = {
    id: string,
    name: string,
    upperName: string | null,
    ownerId: string | null,
    groupId: string | null,
    updatedAt: Date,
    group?: Group | null,
};
type Label = {
    id: string,
    name: string,
    market: string,
    zone: string,
};

type Entry = {
    id: string,
    name: string,
    scopeId: string | null,
    value: string | null,
};

describe('repository/module', () => {
    let context: TestDatabase;
    let groups: DrizzleEntityRepository<Group>;
    let members: DrizzleEntityRepository<Member>;
    let records: DrizzleEntityRepository<Entry>;

    beforeEach(async () => {
        context = await createTestDatabase();
        groups = new DrizzleEntityRepository(context.db, { table: 'groups', entity: 'group' });
        members = new DrizzleEntityRepository(context.db, { table: 'members', entity: 'member' });
        records = new DrizzleEntityRepository(context.db, { table: 'records', entity: 'record' });
    });

    afterEach(async () => {
        await context.teardown();
    });

    it('should refuse a table the relations do not hold', () => {
        expect(() => new DrizzleEntityRepository(context.db, { table: 'foo', entity: 'foo' })).toThrow(TypeError);
    });

    describe('validateRelations', () => {
        it('should attach the entity referred to', async () => {
            const group = await groups.insert(groups.create({ name: 'staff' }));
            const data: Partial<Member> = { groupId: group.id };

            await members.validateRelations(data);

            expect(data.group).toEqual(group);
        });

        it('should refuse a reference to nothing', async () => {
            const error = await members.validateRelations({ groupId: randomUUID() }).catch((e: unknown) => e);

            expect(error).toBeInstanceOf(EntityRelationError);
            expect(error).toBeInstanceOf(EntityValidationError);
        });

        it('should refuse a reference to nothing without a foreign key', async () => {
            await expect(members.validateRelations({ ownerId: randomUUID() })).rejects.toBeInstanceOf(EntityValidationError);
        });

        it('should leave a relation without a reference alone', async () => {
            const data: Partial<Member> = { name: 'foo', groupId: null };

            await members.validateRelations(data);
            await members.validateRelations({ name: 'foo' });

            expect(data).not.toHaveProperty('group');
        });

        it('should store an entity that carries the attached relation', async () => {
            const group = await groups.insert(groups.create({ name: 'staff' }));
            const data: Partial<Member> = { name: 'foo', groupId: group.id };

            await members.validateRelations(data);

            const { id } = await members.insert(members.create(data));

            expect((await members.findOneById(id))?.groupId).toBe(group.id);
        });
    });

    describe('relation errors', () => {
        const expectRelationError = (error: unknown, entity: string) => {
            expect(error).toBeInstanceOf(EntityRelationError);
            expect(error).toBeInstanceOf(EntityValidationError);
            expect((error as EntityRelationError).message).toEqual(expect.stringContaining(entity));
            expect(readErrorCode((error as EntityRelationError).cause)).toEqual('23503');
        };

        it('should answer an insert that refers to nothing with a relation error', async () => {
            const error = await members.insert(members.create({ name: 'foo', groupId: randomUUID() }))
                .catch((e: unknown) => e);

            expectRelationError(error, 'member');
            expect(await members.findManyBy({})).toEqual([]);
        });

        it('should answer a save that refers to nothing with a relation error', async () => {
            const member = await members.insert(members.create({ name: 'foo' }));

            const error = await members.save(members.merge(member, { groupId: randomUUID() }))
                .catch((e: unknown) => e);

            expectRelationError(error, 'member');
            expect((await members.findOneById(member.id))?.groupId).toBeNull();
        });

        it('should answer the removal of an entity that is still referred to with a relation error', async () => {
            const group = await groups.insert(groups.create({ name: 'staff' }));

            await members.insert(members.create({ name: 'foo', groupId: group.id }));

            expectRelationError(await groups.remove(group).catch((e: unknown) => e), 'group');
            expectRelationError(await groups.removeMany([group]).catch((e: unknown) => e), 'group');
            expect(await groups.findOneById(group.id)).not.toBeNull();
        });
    });

    describe('store generated values', () => {
        it('should hand back the update date of an update', async () => {
            const { id, updatedAt } = await members.insert(members.create({ name: 'foo', updatedAt: new Date(0) }));
            const saved = await members.save(members.create({ id, name: 'bar' }));

            expect(saved.updatedAt.getTime()).toBeGreaterThan(updatedAt.getTime());
            expect((await members.findOneById(id))?.updatedAt).toEqual(saved.updatedAt);
        });
    });

    describe('loaded entities', () => {
        it('should renew the update date and the generated columns on a save', async () => {
            const { id } = await members.insert(members.create({ name: 'foo', updatedAt: new Date(0) }));
            const entity = await members.findOneById(id);
            const { updatedAt } = entity!;

            const saved = await members.save(members.merge(entity!, { name: 'bar' }));

            expect(saved.updatedAt.getTime()).toBeGreaterThan(updatedAt.getTime());
            expect(saved.upperName).toBe('BAR');
            expect(await members.findOneById(id)).toEqual(saved);
        });

        it('should answer an insert as it is stored', async () => {
            const id = randomUUID();
            const inserted = await members.insert(members.create({
                id: id.toUpperCase(), 
                name: 'foo', 
                upperName: 'x', 
            }));

            expect(inserted).toMatchObject({ id, upperName: 'FOO' });
            expect(await members.findOneById(id)).toEqual(inserted);
        });
    });

    describe('checkUniqueness', () => {
        it('should check against every row when the existing entity has no id', async () => {
            await records.insert(records.create({ name: 'foo', scopeId: 'a' }));

            await expect(records.checkUniqueness({ name: 'foo' }, records.create({ scopeId: 'a' })))
                .rejects.toBeInstanceOf(EntityConflictError);
        });
    });

    describe('relations and text', () => {
        it('should filter and load by a relation', async () => {
            const group = await groups.insert(groups.create({ name: 'staff' }));
            const { id } = await members.insert(members.create({ name: 'foo', groupId: group.id }));

            await members.insert(members.create({ name: 'bar' }));

            const { data, meta } = await members.findMany({ filters: { group: { name: 'STAFF' } }, relations: ['group'] });

            expect(meta.total).toBe(1);
            expect(data[0]).toMatchObject({ id, group });
            expect((await members.findManyBy({ group: { name: 'staff' } })).map((entity) => entity.id)).toEqual([id]);
        });

        it('should fold text in findMany alone', async () => {
            await records.insert(records.create({ name: 'foo' }));

            expect((await records.findMany({ filters: { name: 'FOO' } })).data).toHaveLength(1);
            expect(await records.findManyBy({ name: 'FOO' })).toEqual([]);
        });

        it('should filter findMany by a uuid', async () => {
            const { id } = await records.insert(records.create({ name: 'foo' }));

            expect((await records.findMany({ filters: { id } })).data).toHaveLength(1);
        });
    });

    describe('transaction', () => {
        it('should reject when the callback caught a failed write', async () => {
            await records.insert(records.create({ name: 'foo', scopeId: 'a' }));

            await expect(records.transaction(async (tx) => {
                await tx.insert(tx.create({ name: 'bar' }));
                await expect(tx.insert(tx.create({ name: 'foo', scopeId: 'a' }))).rejects.toBeInstanceOf(EntityConflictError);
            })).rejects.toThrow('The transaction is not committed');

            expect(await records.findManyBy({})).toHaveLength(1);
        });

        it('should look up a relation among its own writes', async () => {
            await context.db.transaction(async (db) => {
                const group = await new DrizzleEntityRepository<Group>(db, { table: 'groups', entity: 'group' })
                    .insert({ id: randomUUID(), name: 'staff' });
                const data: Partial<Member> = { groupId: group.id };

                await new DrizzleEntityRepository<Member>(db, { table: 'members', entity: 'member' }).validateRelations(data);

                expect(data.group).toEqual(group);
            });
        });

        it('should read by the same conditions with a lock', async () => {
            const group = await groups.insert(groups.create({ name: 'staff' }));
            const { id } = await members.insert(members.create({ name: 'foo', groupId: group.id }));

            await members.insert(members.create({ name: 'bar' }));

            await members.transaction(async (tx) => {
                expect((await tx.findOneById(id))?.name).toBe('foo');
                expect((await tx.findOneBy({ group: { name: 'staff' } }))?.id).toBe(id);
                expect(await tx.findOneBy({ id: [] })).toBeNull();
                expect(await tx.findOneBy(eq('name', 'baz'))).toBeNull();
                expect(await tx.findOneBy({})).not.toBeNull();
            }, { lock: 'write' });
        });
    });

    describe('names of what a write breaks', () => {
        it('should name the relation of a reference to nothing, and of a refused removal', async () => {
            const error = await members.insert(members.create({ name: 'foo', groupId: randomUUID() })).catch((e: unknown) => e);

            expect((error as EntityRelationError).relation).toBe('group');

            const group = await groups.insert(groups.create({ name: 'staff' }));

            await members.insert(members.create({ name: 'foo', groupId: group.id }));

            const refusals = await Promise.allSettled([
                groups.remove(group),
                groups.removeById(group.id),
                groups.removeManyBy({ name: 'staff' }),
            ]);

            expect(refusals.map((el) => el.status === 'rejected' && el.reason.relation)).toEqual(['group', 'group', 'group']);
            await expect(members.validateRelations({ groupId: randomUUID() })).rejects.toMatchObject({ relation: 'group' });
        });

        it('should answer a value a column refuses with a validation error', async () => {
            const missing = await members.insert(members.create({})).catch((e: unknown) => e);

            expect(missing).toBeInstanceOf(EntityValidationError);
            expect(missing).not.toBeInstanceOf(EntityRelationError);
            expect((missing as EntityValidationError).property).toBe('name');

            const malformed = await members.insert(members.create({ name: 'foo', groupId: 'secret' })).catch((e: unknown) => e);

            expect(malformed).toBeInstanceOf(EntityValidationError);
            expect(JSON.stringify(malformed)).not.toContain('secret');
        });
    });

    describe('upsert', () => {
        it('should renew an update date, whatever the entity carries', async () => {
            const stored = await members.insert(members.create({ name: 'foo', updatedAt: new Date(0) }));
            const replaced = await members.upsert(stored);

            expect(replaced.updatedAt.getTime()).toBeGreaterThan(stored.updatedAt.getTime());
            expect(replaced.upperName).toBe('FOO');
        });

        it('should read a property the key leaves out as its default', async () => {
            const labels = new DrizzleEntityRepository<Label>(context.db, { table: 'labels', entity: 'label' });
            const stored = await labels.upsertMany([
                labels.create({ name: 'a' }),
                labels.create({ name: 'a' }),
                labels.create({ name: 'a', market: 'main' }),
                labels.create({ name: 'a', zone: 'a' }),
            ], { by: ['name', 'market', 'zone'] });

            expect(new Set(stored.map(({ id }) => id)).size).toBe(1);
            expect(await labels.findManyBy({})).toEqual([stored[3]]);
        });

        it('should store nothing when a trigger leaves a row out', async () => {
            await context.db.execute(sql.raw(`
                create or replace function skip_group() returns trigger language plpgsql as
                'begin if new.name = ''skip'' then return null; end if; return new; end'
            `));
            await context.db.execute(sql.raw(`
                create trigger skip_group before insert on groups for each row execute function skip_group();
            `));

            await expect(groups.upsertMany([
                groups.create({ name: 'a' }),
                groups.create({ name: 'skip' }),
            ])).rejects.toThrow('not stored');
            expect(await groups.findManyBy({})).toEqual([]);
        });

        it('should replace the row of an identity, and one with nothing but a renewed column', async () => {
            const visits = new DrizzleEntityRepository<{ id: number, seenAt: Date }>(context.db, { table: 'visits', entity: 'visit' });
            const stored = await visits.upsert(visits.create({ seenAt: new Date(0) }));
            const replaced = await visits.upsert(visits.create({ id: stored.id }));

            expect(replaced.id).toBe(stored.id);
            expect(replaced.seenAt.getTime()).toBeGreaterThan(stored.seenAt.getTime());
            expect(await visits.findManyBy({})).toEqual([replaced]);
        });

        it('should write ids that differ in case one after another', async () => {
            const id = randomUUID();
            const stored = await records.upsertMany([
                records.create({ id, name: 'a' }),
                records.create({ id: id.toUpperCase(), name: 'b' }),
            ]);

            expect(await records.findManyBy({})).toEqual([stored[1]]);
        });
    });

    describe('removeManyBy', () => {
        it('should remove the row the hook ran for, also when the hook changes its key', async () => {
            const [a, b] = await groups.saveMany(['a', 'b'].map((name) => groups.create({ name })));

            const renaming = new RenamingRepository<Group>(context.db, { table: 'groups', entity: 'group' });

            RenamingRepository.id = b!.id;

            expect(await renaming.removeManyBy({ name: 'a' })).toBe(1);
            expect(await groups.findManyBy({})).toEqual([b]);
            expect(a!.id).not.toBe(b!.id);
        });

        it('should match by a relation', async () => {
            const group = await groups.insert(groups.create({ name: 'staff' }));

            await members.insert(members.create({ name: 'a', groupId: group.id }));

            const kept = await members.insert(members.create({ name: 'b' }));

            expect(await members.removeManyBy({ group: { name: 'staff' } })).toBe(1);
            expect(await members.findManyBy({})).toEqual([kept]);
        });

        it('should run an overridden hook per row, unless it must not read', async () => {
            const hooked = new GroupRepository(context.db, { table: 'groups', entity: 'group' });

            GroupRepository.removed = [];

            for (const name of ['a', 'b', 'c']) {
                const group = await groups.insert(groups.create({ name }));

                await members.insert(members.create({ name, groupId: name === 'c' ? null : group.id }));
            }

            expect(await hooked.removeManyBy({ name: ['a', 'b'] })).toBe(2);
            expect(GroupRepository.removed.map((group) => group.name).sort()).toEqual(['a', 'b']);
            expect(await hooked.removeManyBy({ name: 'c' }, { load: false })).toBe(1);
            expect(GroupRepository.removed).toHaveLength(2);
            expect(await groups.findManyBy({})).toEqual([]);
        });
    });

    describe.runIf(isServer)('lock', () => {
        it('should let another transaction read a row it only reads itself', async () => {
            const { id } = await records.insert(records.create({ name: 'foo' }));

            await records.transaction(async (tx) => {
                await tx.findOneById(id);

                const other = await records.transaction((inner) => inner.findOneById(id), { lock: 'read' });

                expect(other?.id).toBe(id);
            }, { lock: 'read' });
        });

        it('should answer a deadlock with an error of its own', async () => {
            const { id } = await records.insert(records.create({ name: 'foo' }));
            const read = Array.from({ length: 2 }, () => Promise.withResolvers<void>());

            // both hold the shared lock, then both write
            const results = await Promise.allSettled(read.map((own, index) => records.transaction(async (tx) => {
                await tx.findOneById(id);
                own.resolve();
                await read[1 - index]!.promise;
                await tx.updateById(id, { value: `${index}` });
            }, { lock: 'read' })));

            expect(results.map((result) => result.status).sort()).toEqual(['fulfilled', 'rejected']);
            expect(results.find((result) => result.status === 'rejected')?.reason).toBeInstanceOf(EntityDeadlockError);
        });

        const isLocked = async (id: string) => {
            try {
                await context.db.execute(sql`select 1 from records where id = ${id} for update nowait`);

                return false;
            } catch (e) {
                if (readErrorCode(e) === '55P03') {
                    return true;
                }

                throw e;
            }
        };

        const increment = async (tx: DrizzleEntityRepository<Entry>, id: string) => {
            const entity = await tx.findOneById(id);

            await tx.save(tx.merge(entity!, { value: `${Number(entity!.value) + 1}` }));
        };

        it.each<EntityRepositoryLockMode>(['read', 'write', 'write-non-key'])('should lock the row a single-row read loads (%s)', async (lock) => {
            const { id } = await records.insert(records.create({ name: 'foo' }));
            const other = await records.insert(records.create({ name: 'bar' }));

            await records.transaction(async (tx) => {
                await tx.transaction((nested) => nested.findOneById(id));

                expect(await isLocked(id)).toBe(true);
                expect(await isLocked(other.id)).toBe(false);
            }, { lock });

            expect(await isLocked(id)).toBe(false);
        });

        it('should take no lock by default', async () => {
            const { id } = await records.insert(records.create({ name: 'foo' }));

            await records.transaction(async (tx) => {
                await tx.findOneById(id);

                expect(await isLocked(id)).toBe(false);
            });
        });

        it('should lose no update of concurrent writers', async () => {
            const { id } = await records.insert(records.create({ name: 'foo', value: '0' }));

            await Promise.all(Array.from({ length: 5 }, () => records.transaction(
                (tx) => increment(tx, id),
                { lock: 'write-non-key' },
            )));

            expect((await records.findOneById(id))?.value).toBe('5');
        });

        it('should let a reference to the locked row in under write-non-key alone', async () => {
            const group = await groups.insert(groups.create({ name: 'staff' }));

            await groups.transaction(async (tx) => {
                await tx.findOneById(group.id);
                await members.insert(members.create({ name: 'foo', groupId: group.id }));
            }, { lock: 'write-non-key' });

            let isInserted = false;
            let insert: Promise<void> | undefined;

            await groups.transaction(async (tx) => {
                await tx.findOneById(group.id);

                insert = members.insert(members.create({ name: 'bar', groupId: group.id })).then(() => {
                    isInserted = true;
                });

                await vi.waitFor(async () => {
                    const { rows } = await context.db.execute(sql`
                        select 1 from pg_stat_activity
                        where datname = current_database() and wait_event_type = 'Lock'
                    `);

                    expect(rows).toHaveLength(1);
                }, { timeout: 4_000, interval: 10 });
                expect(isInserted).toBe(false);
            }, { lock: 'write' });

            await insert;
            expect(isInserted).toBe(true);
        });
    });

    describe('updateById', () => {
        it('should renew the update date', async () => {
            const { id } = await members.insert(members.create({ name: 'foo', updatedAt: new Date(0) }));

            expect(await members.updateById(id, { name: 'bar' })).toBe(true);

            const member = await members.findOneById(id);

            expect(member?.name).toEqual('bar');
            expect(member?.upperName).toEqual('BAR');
            expect(member!.updatedAt.getTime()).toBeGreaterThan(0);
        });

        it('should set a column whose name differs from its property', async () => {
            const { id } = await records.insert(records.create({ name: 'a', scopeId: 'x' }));

            expect(await records.updateById(id, { scopeId: 'y' })).toBe(true);
            expect((await records.findOneById(id))?.scopeId).toEqual('y');
        });

        it.each([
            ['a generated column', { upperName: 'FOO' }],
            ['a relation', { group: { id: randomUUID(), name: 'staff' } }],
            ['a column by its database name', { group_id: randomUUID() }],
            ['a key of every object', { constructor: 'foo' }],
        ])('should refuse %s', async (_name, patch) => {
            const { id } = await members.insert(members.create({ name: 'foo' }));

            await expect(members.updateById(id, patch as never)).rejects.toBeInstanceOf(TypeError);
        });

        it.each([
            ['an SQL expression', () => sql`upper(name)`],
            ['an aliased SQL expression', () => sql`upper(name)`.as('name')],
            ['a column', () => schema.members.ownerId],
            ['a table', () => schema.members],
            ['a subquery', () => context.db.select().from(schema.members).as('m')],
            ['a query', () => context.db.select({ name: schema.members.name }).from(schema.members)],
            ['a placeholder', () => sql.placeholder('name')],
            ['a parameter', () => sql.param('bar')],
        ])('should refuse %s as a value before the statement', async (_name, build) => {
            const { id } = await members.insert(members.create({ name: 'foo' }));

            await expect(members.updateById(id, { name: build() as never })).rejects.toBeInstanceOf(TypeError);
            // also where no row has the id
            await expect(members.updateById(randomUUID(), { name: build() as never })).rejects.toBeInstanceOf(TypeError);
            expect((await members.findOneById(id))?.name).toEqual('foo');
        });

        it('should answer a reference to nothing with a relation error', async () => {
            const group = await groups.insert(groups.create({ name: 'staff' }));
            const { id } = await members.insert(members.create({ name: 'foo' }));

            const error = await members.updateById(id, { groupId: randomUUID() }).catch((e: unknown) => e);

            expect(error).toBeInstanceOf(EntityRelationError);
            expect(readErrorCode((error as EntityRelationError).cause)).toEqual('23503');
            expect(await members.updateById(id, { groupId: group.id })).toBe(true);
            expect((await members.findOneById(id))?.groupId).toEqual(group.id);
        });
    });

    describe('removeById', () => {
        it('should answer the removal of a row that is still referred to with a relation error', async () => {
            const group = await groups.insert(groups.create({ name: 'staff' }));
            const member = await members.insert(members.create({ name: 'foo', groupId: group.id }));

            const error = await groups.removeById(group.id).catch((e: unknown) => e);

            expect(error).toBeInstanceOf(EntityRelationError);
            expect((error as EntityRelationError).message).toEqual(expect.stringContaining('group'));
            expect(readErrorCode((error as EntityRelationError).cause)).toEqual('23503');
            expect(await groups.findOneById(group.id)).toEqual(group);

            expect(await members.removeById(member.id)).toBe(true);
            expect(await groups.removeById(group.id)).toBe(true);
            expect(await groups.findManyBy({})).toEqual([]);
        });
    });

    describe('beforeRemove', () => {
        let hooked: GroupRepository;

        const recordNames = async () => (await records.findManyBy({})).map((record) => record.name).sort();

        beforeEach(() => {
            GroupRepository.removed = [];
            hooked = new GroupRepository(context.db, { table: 'groups', entity: 'group' });
        });

        it('should run for the stored row before remove removes it', async () => {
            const group = await groups.insert(groups.create({ name: 'staff' }));

            await members.insert(members.create({ name: 'foo', groupId: group.id }));
            await hooked.remove({ id: group.id } as Group);

            expect(GroupRepository.removed).toEqual([group]);
            expect(await groups.findManyBy({})).toEqual([]);
            expect(await members.findManyBy({})).toEqual([]);
            expect(await recordNames()).toEqual(['removed:staff']);
        });

        it('should not run for an entity that is not stored', async () => {
            const group = await groups.insert(groups.create({ name: 'staff' }));

            await hooked.remove({ id: randomUUID(), name: 'staff' });
            await hooked.remove({ id: 'foo', name: 'staff' });
            await hooked.remove({ name: 'staff' } as Group);
            await hooked.removeMany([{ id: randomUUID(), name: 'staff' }, { id: 'foo', name: 'staff' }]);

            expect(GroupRepository.removed).toEqual([]);
            expect(await groups.findManyBy({})).toEqual([group]);
        });

        it('should run for every row of removeMany', async () => {
            const a = await groups.insert(groups.create({ name: 'a' }));
            const b = await groups.insert(groups.create({ name: 'b' }));

            await members.insert(members.create({ name: 'foo', groupId: b.id }));
            await hooked.removeMany([a, { id: randomUUID(), name: 'c' }, b], { chunkSize: 1 });

            expect(GroupRepository.removed).toEqual([a, b]);
            expect(await groups.findManyBy({})).toEqual([]);
            expect(await recordNames()).toEqual(['removed:a', 'removed:b']);
        });

        it('should undo what it wrote when a row is still referred to', async () => {
            const group = await groups.insert(groups.create({ name: 'staff' }));
            const kept = await groups.insert(groups.create({ name: 'kept' }));

            const member = await members.insert(members.create({ name: 'foo', groupId: group.id }));

            await members.insert(members.create({ name: 'bar', groupId: kept.id }));

            const errors = [
                await hooked.remove(kept).catch((e: unknown) => e),
                await hooked.removeById(kept.id).catch((e: unknown) => e),
                await hooked.removeMany([group, kept]).catch((e: unknown) => e),
            ];

            errors.forEach((error) => {
                expect(error).toBeInstanceOf(EntityRelationError);
                expect(readErrorCode((error as EntityRelationError).cause)).toEqual('23503');
            });
            expect(GroupRepository.removed).toHaveLength(4);
            expect(await recordNames()).toEqual([]);
            expect((await groups.findManyBy({})).map((row) => row.name).sort()).toEqual(['kept', 'staff']);
            expect((await members.findOneById(member.id))?.groupId).toEqual(group.id);
        });

        it('should run for the row removeById reads, unless load is false', async () => {
            const a = await groups.insert(groups.create({ name: 'a' }));
            const b = await groups.insert(groups.create({ name: 'b' }));
            const c = await groups.insert(groups.create({ name: 'c' }));

            await members.insert(members.create({ name: 'foo', groupId: a.id }));

            expect(await hooked.removeById(a.id)).toBe(true);
            expect(await hooked.removeById(b.id, { load: true })).toBe(true);
            expect(await hooked.removeById(c.id, { load: false })).toBe(true);
            expect(await hooked.removeById(c.id)).toBe(false);
            expect(await hooked.removeById(randomUUID())).toBe(false);

            expect(GroupRepository.removed).toEqual([a, b]);
            expect(await recordNames()).toEqual(['removed:a', 'removed:b']);
            expect(await groups.findManyBy({})).toEqual([]);
        });

        it('should keep the rules for the id', async () => {
            const transaction = vi.spyOn(context.db, 'transaction');

            class AssignmentRepository extends DrizzleEntityRepository {
                protected override async beforeRemove(): Promise<void> {
                    throw new Error('foo');
                }
            }
            const assignments = new AssignmentRepository(context.db, { table: 'assignments', entity: 'assignment' });

            expect(await hooked.removeById('foo')).toBe(false);
            await expect(hooked.removeById(0 as unknown as string)).rejects.toBeInstanceOf(TypeError);
            await expect(assignments.removeById('foo')).rejects.toBeInstanceOf(TypeError);
            expect(transaction).not.toHaveBeenCalled();
        });

        it('should run once for several callers of removeById, of which one gets true', async () => {
            const group = await groups.insert(groups.create({ name: 'staff' }));

            await members.insert(members.create({ name: 'foo', groupId: group.id }));

            const results = await Promise.all(Array.from({ length: 5 }, () => hooked.removeById(group.id)));

            expect(results.filter(Boolean)).toHaveLength(1);
            expect(GroupRepository.removed).toEqual([group]);
            expect(await recordNames()).toEqual(['removed:staff']);
        });

        it('should run in the transaction of the caller, with its database', async () => {
            const group = await groups.insert(groups.create({ name: 'staff' }));

            await expect(hooked.transaction(async (tx) => {
                expect(await tx.removeById(group.id)).toBe(true);
                await tx.remove(group);

                throw new Error('foo');
            })).rejects.toThrow('foo');

            expect(GroupRepository.removed).toEqual([group]);
            expect(await recordNames()).toEqual([]);
            expect(await groups.findManyBy({})).toEqual([group]);
        });

        it('should open no transaction without an override, or with load: false', async () => {
            const a = await groups.insert(groups.create({ name: 'a' }));
            const b = await groups.insert(groups.create({ name: 'b' }));
            const c = await groups.insert(groups.create({ name: 'c' }));
            const transaction = vi.spyOn(context.db, 'transaction');

            await groups.remove(a);
            expect(await groups.removeById(b.id)).toBe(true);
            expect(await hooked.removeById(c.id, { load: false })).toBe(true);

            expect(transaction).not.toHaveBeenCalled();
            expect(GroupRepository.removed).toEqual([]);
            expect(await groups.findManyBy({})).toEqual([]);
        });
    });
});
