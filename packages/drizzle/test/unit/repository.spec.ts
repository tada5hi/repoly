/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import { randomUUID } from 'node:crypto';
import { eq } from '@rapiq/core';
import type { EntityRepositoryLockMode } from 'repoly';
import { EntityConflictError, EntityRelationError, EntityValidationError } from 'repoly';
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
import * as schema from '../data/schema';
import { createTestDatabase, isServer } from '../database';

type Group = { id: string, name: string };
type Member = {
    id: string,
    name: string,
    upperName: string | null,
    ownerId: string | null,
    groupId: string | null,
    updatedAt: Date,
    group?: Group | null,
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

    describe.runIf(isServer)('lock', () => {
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

        it.each<EntityRepositoryLockMode>(['write', 'write-non-key'])('should lock the row a single-row read loads (%s)', async (lock) => {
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

    describe('findManyBy with an order', () => {
        it('should order by a column whose name differs from its property', async () => {
            await records.insert(records.create({ name: 'a', scopeId: 'y' }));
            await records.insert(records.create({ name: 'b', scopeId: 'z' }));
            await records.insert(records.create({ name: 'c', scopeId: 'x' }));

            const rows = await records.findManyBy({}, { order: { scopeId: 'DESC' } });

            expect(rows.map((row) => row.name)).toEqual(['b', 'a', 'c']);
        });

        it.each([
            ['a relation', { group: 'ASC' }],
            ['a column by its database name', { group_id: 'ASC' }],
            ['a key of every object', { constructor: 'ASC' }],
        ])('should refuse %s', async (_name, order) => {
            await expect(members.findManyBy({}, { order: order as never })).rejects.toBeInstanceOf(TypeError);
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
});
