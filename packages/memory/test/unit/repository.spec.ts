/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import { randomUUID } from 'node:crypto';
import { EntityConflictError, isUUID } from 'repoly';
import {
    defineQuery,
    eq,
    ne,
    or,
} from '@rapiq/core';
import {
    describe,
    expect,
    it,
    vi,
} from 'vitest';
import type { MemoryEntityRepositoryOptions } from '../../src';
import { MemoryEntityRepository, MemoryStore } from '../../src';
import type { TrackedEntity } from '../data/tracked-repository';
import { TrackedRepository } from '../data/tracked-repository';
import { User } from '../data/user';

type Entity = {
    id: string,
    name: string,
    scopeId?: string | null,
    tags?: string[],
    createdAt?: Date,
};

function build(options?: MemoryEntityRepositoryOptions<Entity>) {
    return new MemoryEntityRepository<Entity>(options);
}

describe('src/repository', () => {
    describe('seed, getAll & clear', () => {
        it('should seed one or many rows', () => {
            const repository = build();

            const one = repository.seed({ name: 'a' });
            const many = repository.seed([{ name: 'b' }, { name: 'c' }]);

            expect(isUUID(one.id)).toBeTruthy();
            expect(repository.getAll()).toEqual([one, ...many]);
        });

        it('should apply the defaults to a seeded row unless it names the property', () => {
            const repository = build({ defaults: { scopeId: null } });

            expect(repository.seed({ name: 'a' }).scopeId).toBeNull();
            expect(repository.seed({ name: 'b', scopeId: 'x' }).scopeId).toEqual('x');
        });

        it.each([
            ['save' as const],
            ['insert' as const],
        ])('should apply the defaults to a new row (%s)', async (method) => {
            const repository = build({ defaults: { scopeId: null, tags: ['x'] } });

            const a = await repository[method](repository.create({ name: 'a' }));
            const b = await repository[method](repository.create({
                name: 'b',
                scopeId: 'x',
                tags: undefined,
            }));

            expect(a).toMatchObject({ scopeId: null, tags: ['x'] });
            expect(b).toMatchObject({ scopeId: 'x', tags: ['x'] });
            expect(repository.getAll()).toEqual([a, b]);

            // no row shares a value with another one, or with the defaults
            a.tags!.push('y');

            expect(repository.seed({ name: 'c' }).tags).toEqual(['x']);
            expect(repository.getAll()[0]!.tags).toEqual(['x']);
        });

        it('should apply no defaults to an update', async () => {
            const repository = build({ defaults: { scopeId: null } });
            const { id } = repository.seed({ name: 'a', scopeId: 'x' });

            const saved = await repository.save(repository.create({ id, name: 'b' }));

            expect(saved).toEqual({ id, name: 'b' });
            expect(repository.getAll()).toEqual([{
                id,
                name: 'b',
                scopeId: 'x',
            }]);
        });

        it('should check the unique keys of a new row with the defaults', async () => {
            const repository = build({ defaults: { scopeId: 'x' }, uniqueProperties: [['name', 'scopeId']] });

            repository.seed({ name: 'a' });

            const entity = repository.create({ name: 'a' });

            await expect(repository.insert(entity)).rejects.toBeInstanceOf(EntityConflictError);
            expect(entity).toEqual({ name: 'a' });
        });

        it('should refuse to seed a row that conflicts', () => {
            const repository = build({ uniqueProperties: [['name']] });
            const { id } = repository.seed({ name: 'a' });

            expect(() => repository.seed({ name: 'a' })).toThrow(EntityConflictError);
            expect(() => repository.seed({ id, name: 'b' })).toThrow(EntityConflictError);
            expect(repository.getAll()).toHaveLength(1);
        });

        it('should remove every row', async () => {
            const repository = build();

            repository.seed([{ name: 'a' }, { name: 'b' }]);

            repository.clear();

            expect(repository.getAll()).toEqual([]);
        });
    });

    describe('stored rows', () => {
        it('should not change with an object the caller holds', async () => {
            const repository = build();
            const seeded = repository.seed({ name: 'a', tags: ['x'] });
            const saved = await repository.save(repository.create({ name: 'b', tags: ['x'] }));

            for (const entity of [
                seeded,
                saved,
                ...repository.getAll(),
                await repository.findOneById(seeded.id),
                ...await repository.findManyBy({}),
            ]) {
                entity!.name = 'changed';
                entity!.tags!.push('y');
            }

            expect(repository.getAll()).toEqual([
                {
                    id: seeded.id,
                    name: 'a',
                    tags: ['x'],
                },
                {
                    id: saved.id,
                    name: 'b',
                    tags: ['x'],
                },
            ]);
        });

        it('should keep the class of an entity', async () => {
            const repository = new MemoryEntityRepository<User>();
            const user = Object.assign(new User(), { name: 'a' });

            await repository.save(user);

            const found = await repository.findOneById(user.id);

            expect(found).toBeInstanceOf(User);
            expect(found!.label()).toEqual('user:a');
        });

        it('should match a date by its value', async () => {
            const repository = build({ uniqueProperties: [['createdAt']] });
            const row = repository.seed({ name: 'a', createdAt: new Date(0) });

            expect(await repository.findOneBy({ createdAt: new Date(0) })).toEqual(row);
            expect(await repository.findOneBy({ createdAt: [new Date(0)] })).toEqual(row);
            await expect(repository.checkUniqueness({ createdAt: new Date(0) }))
                .rejects.toBeInstanceOf(EntityConflictError);
        });
    });

    describe('id', () => {
        it.each([
            ['save' as const],
            ['insert' as const],
        ])('should %s an entity without an id under a new one', async (method) => {
            const repository = build();

            const entity = await repository[method]({ name: 'a' } as Entity);

            expect(isUUID(entity.id)).toBeTruthy();
            expect(await repository.findOneById(entity.id)).toEqual(entity);
        });

        it('should seed a row under a new id when the data has it undefined', () => {
            expect(isUUID(build().seed({ id: undefined, name: 'a' }).id)).toBeTruthy();
        });

        it('should tell an id from a name by isId', async () => {
            const repository = build({ isId: (value) => /^\d+$/.test(value) });
            const row = repository.seed({ id: '1', name: 'a' });
            const other = repository.seed({ name: 'b' });

            expect(await repository.findOneById('1')).toEqual(row);
            expect(await repository.findOneByIdOrName('1')).toEqual(row);
            expect(await repository.findOneByIdOrName('a')).toEqual(row);
            expect(await repository.findManyBy({ id: ['1', other.id] })).toEqual([row]);

            // stored, but no id of the entity
            expect(await repository.findOneById(other.id)).toBeNull();

            await repository.remove(other);
            await repository.remove(row);

            expect(repository.getAll()).toEqual([other]);
        });
    });

    describe('primaryProperties', () => {
        it('should refuse a lookup by id without a primary property', async () => {
            const repository = build({ primaryProperties: [], entity: 'row' });
            const row = repository.seed({ name: 'a' });

            await expect(repository.findOneById('a')).rejects.toThrow(TypeError);
            await expect(repository.findOneById('a'))
                .rejects.toThrow('A lookup by id requires a single primary property, the row has 0.');
            expect(await repository.findOneByIdOrName('a')).toEqual(row);
        });
    });

    describe('options', () => {
        it('should look up the configured name property', async () => {
            const repository = new MemoryEntityRepository<{ id: string, slug: string }>({ nameProperty: 'slug' });
            const row = repository.seed({ slug: 'a' });

            expect(await repository.findOneByName('a')).toEqual(row);
            expect(await repository.findOneByIdOrName('a')).toEqual(row);
        });

        it('should compare with the values of a scope and read no operators in them', async () => {
            const repository = build({ scopeProperties: ['scopeId'] });
            const row = repository.seed({ name: 'a', scopeId: 'x' });

            expect(await repository.findOneByName('a', { scope: { scopeId: ['x', 'y'] } })).toEqual(row);
            expect(await repository.findOneByName('a', { scope: { scopeId: { a: 1 } } })).toBeNull();
            await expect(repository.findOneByName('a', { scope: { scopeId: { $ne: 'q' } } })).rejects.toThrow(TypeError);
        });

        it('should name the entity in the conflict message', async () => {
            const repository = build({ entity: 'role', uniqueProperties: [['name']] });

            repository.seed({ name: 'a' });

            await expect(repository.checkUniqueness({ name: 'a' })).rejects.toThrow('The role already exists.');
        });

        it('should insert a partly unset key that checkUniqueness refuses', async () => {
            const repository = build({ uniqueProperties: [['name', 'scopeId']] });

            repository.seed({ name: 'a', scopeId: null });

            await expect(repository.checkUniqueness({ name: 'a', scopeId: null }))
                .rejects.toBeInstanceOf(EntityConflictError);

            await repository.insert(repository.create({ name: 'a', scopeId: null }));
            await repository.insert(repository.create({ name: 'a' }));

            expect(repository.getAll()).toHaveLength(3);
        });

        it('should check every unique key and skip one that is unset as a whole', async () => {
            const repository = build({ uniqueProperties: [['name', 'scopeId'], ['createdAt']] });

            repository.seed([
                { name: 'a', createdAt: new Date(0) },
                { name: 'b' },
            ]);

            await expect(repository.checkUniqueness({ name: 'c' })).resolves.toBeUndefined();
            await expect(repository.checkUniqueness({ name: 'c', createdAt: new Date(0) }))
                .rejects.toBeInstanceOf(EntityConflictError);
        });
    });

    describe('validateRelations', () => {
        it('should accept everything without a handler', async () => {
            await expect(build().validateRelations({ scopeId: 'x' })).resolves.toBeUndefined();
        });

        it('should run the handler', async () => {
            const repository = build();
            const error = new Error('missing');

            repository.onValidateRelations(async (data) => {
                if (data.scopeId === 'missing') {
                    throw error;
                }
            });

            await expect(repository.validateRelations({ scopeId: 'missing' })).rejects.toBe(error);
            await expect(repository.validateRelations({ scopeId: 'x' })).resolves.toBeUndefined();
        });
    });

    describe('findMany', () => {
        it('should return every row with the total', async () => {
            const repository = build();
            const rows = repository.seed([{ name: 'a' }, { name: 'b' }]);

            expect(await repository.findMany(defineQuery())).toEqual({ data: rows, meta: { total: 2 } });
        });

        it('should apply the filters, the sorts and the pagination', async () => {
            const repository = build();
            const rows = repository.seed([
                { name: 'b', scopeId: 'x' },
                { name: 'a', scopeId: 'x' },
                { name: 'c', scopeId: 'X' },
                { name: 'd' },
            ]);

            // the filters of a query fold text by default
            expect(await repository.findMany(defineQuery({
                filters: { scopeId: 'x' },
                sorts: '-name',
                pagination: { limit: 1, offset: 1 },
            }))).toEqual({
                data: [rows[0]],
                meta: {
                    total: 3,
                    limit: 1,
                    offset: 1,
                },
            });
            expect((await repository.findMany(defineQuery({ pagination: { offset: 2 } }))).data)
                .toEqual([rows[2], rows[3]]);
            expect(repository.getAll()).toEqual(rows);
        });

        it('should answer copies of whole rows, whatever the fields name', async () => {
            const repository = new MemoryEntityRepository<User>();
            const user = repository.seed(Object.assign(new User(), { name: 'a' }));

            const { data } = await repository.findMany({ fields: ['name'] });

            data[0]!.name = 'changed';

            expect(repository.getAll()[0]!.id).toEqual(user.id);
            expect(repository.getAll()[0]!.name).toEqual('a');
            expect(data[0]!.id).toEqual(user.id);
        });
    });

    describe('findOneBy & findManyBy', () => {
        it('should refuse an id no row can have with the error of rapiq', async () => {
            const where = or(eq('id', 'foo'), eq('name', 'a'));

            await expect(build().findManyBy(where)).rejects.toMatchObject({ code: 'keyValueInvalid' });
            // the ids of the entity, not uuids
            await expect(build({ isId: (value) => value === 'foo' }).findManyBy(where)).resolves.toEqual([]);
        });

        it('should match null with a row that lacks the key', async () => {
            const repository = build();
            const row = repository.seed({ name: 'a' });

            repository.seed({ name: 'b', scopeId: 'x' });

            expect(await repository.findManyBy({ scopeId: null })).toEqual([row]);
            expect(await repository.findManyBy(ne('scopeId', 'x'))).toEqual([row]);
        });

        it('should compare text exactly', async () => {
            const repository = build();
            const row = repository.seed({ name: 'Foo' });

            expect(await repository.findOneBy({ name: 'foo' })).toBeNull();
            expect(await repository.findOneBy({ name: ['foo'] })).toBeNull();
            expect(await repository.findOneBy({ name: { $startsWith: 'fo' } })).toBeNull();
            expect(await repository.findOneBy({ name: 'Foo' })).toEqual(row);
        });
    });

    describe('transaction', () => {
        it('should undo only the nested writes with join: false', async () => {
            const repository = build();

            await repository.transaction(async (tx) => {
                await tx.save(tx.create({ name: 'outer' }));

                await expect(tx.transaction(async (nested) => {
                    await nested.save(nested.create({ name: 'inner' }));

                    throw new Error('foo');
                }, { join: false })).rejects.toThrow('foo');
            });

            expect(repository.getAll().map((row) => row.name)).toEqual(['outer']);
        });

        it('should undo a nested transaction with join: false when the outer one throws', async () => {
            const repository = build();

            await expect(repository.transaction(async (tx) => {
                await tx.transaction((nested) => nested.save(nested.create({ name: 'inner' })), { join: false });

                throw new Error('foo');
            })).rejects.toThrow('foo');

            expect(repository.getAll()).toEqual([]);
        });

        it('should run concurrent transactions one after the other', async () => {
            const repository = build();
            const run = (name: string, fail: boolean) => repository.transaction(async (tx) => {
                await tx.save(tx.create({ name }));
                await Promise.resolve();

                if (fail) {
                    throw new Error(name);
                }
            });

            const results = await Promise.allSettled([run('a', true), run('b', false), run('c', true)]);

            expect(results.map((result) => result.status)).toEqual(['rejected', 'fulfilled', 'rejected']);
            expect(repository.getAll().map((row) => row.name)).toEqual(['b']);
        });

        it('should pass a subclass to the callback and accept a lock', async () => {
            class RoleRepository extends MemoryEntityRepository<Entity> {
                findRole() {
                    return this.findOneByName('role');
                }
            }
            const repository = new RoleRepository();
            const row = repository.seed({ name: 'role' });

            expect(await repository.transaction((tx) => tx.findRole(), { lock: 'write' })).toEqual(row);
        });
    });

    describe('updateById', () => {
        it('should refuse a key the rows do not store only when the properties are set', async () => {
            const open = build();
            const strict = build({ properties: ['id', 'name', 'scopeId'] });
            const patch = { foo: 'bar' } as Partial<Entity>;

            const { id } = open.seed({ name: 'a' });
            const { id: strictId } = strict.seed({ name: 'a' });

            expect(await open.updateById(id, patch)).toBe(true);
            expect(await open.findOneById(id)).toEqual({
                id,
                name: 'a',
                foo: 'bar',
            });
            await expect(strict.updateById(strictId, patch)).rejects.toBeInstanceOf(TypeError);
            expect(await strict.updateById(strictId, { scopeId: 'x' })).toBe(true);
        });

        it('should refuse the prototype as a key and keep the one of the row, also without the properties', async () => {
            const repository = build({ isId: () => true });
            const patch = JSON.parse('{"__proto__":{"role":"admin"}}');

            repository.seed({ id: '1', name: 'a' });

            await expect(repository.updateById('1', patch)).rejects.toBeInstanceOf(TypeError);

            const [row] = repository.getAll();

            expect(Object.getPrototypeOf(row)).toBe(Object.prototype);
            expect((row as { role?: string }).role).toBeUndefined();
        });

        it('should keep the class of the row and copy the values of the patch', async () => {
            const repository = new MemoryEntityRepository<User & { tags?: string[] }>();
            const { id } = await repository.insert(Object.assign(new User(), { name: 'a' }));
            const tags = ['x'];

            await repository.updateById(id, { tags });
            tags.push('y');

            const found = await repository.findOneById(id);

            expect(found).toBeInstanceOf(User);
            expect(found?.tags).toEqual(['x']);
        });

        it('should check the unique keys as an index does', async () => {
            const repository = build({ uniqueProperties: [['name', 'scopeId']] });
            const { id } = repository.seed({ name: 'a', scopeId: 'x' });

            repository.seed({ name: 'b', scopeId: 'x' });
            repository.seed({ name: 'c', scopeId: null });

            await expect(repository.updateById(id, { name: 'b' })).rejects.toBeInstanceOf(EntityConflictError);
            expect(await repository.updateById(id, { name: 'c', scopeId: null })).toBe(true);
        });

        it('should take the ids of the entity', async () => {
            const repository = build({ isId: (value) => /^\d+$/.test(value) });

            repository.seed({ id: '1', name: 'a' });

            expect(await repository.updateById('1', { name: 'b' })).toBe(true);
            expect(await repository.updateById('one', { name: 'c' })).toBe(false);
            expect(await repository.findOneById('1')).toEqual({ id: '1', name: 'b' });
        });
    });

    describe('removeById', () => {
        it('should take the ids of the entity', async () => {
            const repository = build({ isId: (value) => /^\d+$/.test(value) });

            repository.seed([{ id: '1', name: 'a' }, { id: '2', name: 'b' }]);

            expect(await repository.removeById('one')).toBe(false);
            expect(await repository.removeById('1')).toBe(true);
            expect(repository.getAll()).toEqual([{ id: '2', name: 'b' }]);
        });

        it('should restore the row with the transaction', async () => {
            const repository = build();
            const row = repository.seed({ name: 'a' });

            await expect(repository.transaction(async (tx) => {
                expect(await tx.removeById(row.id)).toBe(true);

                throw new Error('foo');
            })).rejects.toThrow('foo');

            expect(repository.getAll()).toEqual([row]);
        });
    });

    describe('beforeRemove', () => {
        const names = (repository: TrackedRepository) => repository.getAll().map((row) => row.name);

        it('should run for the stored row before remove removes it', async () => {
            const repository = new TrackedRepository();
            const row = repository.seed({ name: 'a', scopeId: 'x' });

            await repository.remove({ id: row.id } as TrackedEntity);

            expect(repository.removed).toEqual([row]);
            expect(names(repository)).toEqual(['removed:a']);

            // a copy: the hook can not change the store through it
            repository.removed[0]!.name = 'b';
            expect(names(repository)).toEqual(['removed:a']);
        });

        it('should not run for an entity that is not stored', async () => {
            const repository = new TrackedRepository();
            const row = repository.seed({ name: 'a' });

            await repository.remove({ id: 'foo', name: 'a' });
            await repository.remove({ id: '8f3b1c9e-6c1d-4a35-9c59-6a0a4a3c1f10', name: 'a' });
            await repository.remove({ name: 'a' } as TrackedEntity);
            await repository.removeMany([{ id: 'foo', name: 'a' }]);

            expect(repository.removed).toEqual([]);
            expect(repository.getAll()).toEqual([row]);
        });

        it('should run for every row of removeMany', async () => {
            const repository = new TrackedRepository();
            const rows = repository.seed([{ name: 'a' }, { name: 'b' }]);

            await repository.removeMany(rows);

            expect(repository.removed).toEqual(rows);
            expect(names(repository)).toEqual(['removed:a', 'removed:b']);
        });

        it('should undo what it wrote and removed when a later row of removeMany is refused', async () => {
            const repository = new TrackedRepository();
            const rows = repository.seed([{ name: 'a' }, { name: 'locked' }]);

            await expect(repository.removeMany(rows)).rejects.toThrow('locked');

            expect(repository.getAll()).toEqual(rows);
        });

        it('should undo what it wrote when it refuses a remove or a removeById', async () => {
            const repository = new TrackedRepository();
            const row = repository.seed({ name: 'locked' });

            await expect(repository.remove(row)).rejects.toThrow('locked');
            await expect(repository.removeById(row.id)).rejects.toThrow('locked');

            expect(repository.getAll()).toEqual([row]);
        });

        it('should answer true for one of two removals by id that join one transaction', async () => {
            const repository = new TrackedRepository();
            const [row] = repository.seed([{ name: 'foo' }]);

            const output = await repository.transaction((tx) => Promise.all([
                tx.removeById(row!.id),
                tx.removeById(row!.id),
            ]));

            expect(output.filter(Boolean)).toHaveLength(1);
            expect(names(repository)).not.toContain('foo');
        });

        it('should run for the row removeById reads, unless load is false', async () => {
            const repository = new TrackedRepository();
            const [a, b, c] = repository.seed([{ name: 'a' }, { name: 'b' }, { name: 'c' }]);

            expect(await repository.removeById(a!.id)).toBe(true);
            expect(await repository.removeById(b!.id, { load: true })).toBe(true);
            expect(await repository.removeById(c!.id, { load: false })).toBe(true);
            expect(await repository.removeById(c!.id)).toBe(false);

            expect(repository.removed).toEqual([a, b]);
            expect(names(repository)).toEqual(['removed:a', 'removed:b']);
        });

        it('should keep the rules for the id', async () => {
            const repository = new TrackedRepository();
            const composite = new TrackedRepository({ primaryProperties: ['id', 'name'] });

            repository.seed({ name: 'a' });

            expect(await repository.removeById('foo')).toBe(false);
            await expect(repository.removeById(0 as unknown as string)).rejects.toBeInstanceOf(TypeError);
            await expect(composite.removeById('foo')).rejects.toBeInstanceOf(TypeError);
            expect(repository.removed).toEqual([]);
        });

        it('should run once for several callers of removeById, of which one gets true', async () => {
            const repository = new TrackedRepository();
            const { id } = repository.seed({ name: 'a' });

            const results = await Promise.all([
                repository.removeById(id),
                repository.removeById(id),
                repository.removeById(id),
            ]);

            expect(results.filter(Boolean)).toHaveLength(1);
            expect(repository.removed).toHaveLength(1);
            expect(names(repository)).toEqual(['removed:a']);
        });

        it('should run in the transaction of the caller', async () => {
            const repository = new TrackedRepository();
            const row = repository.seed({ name: 'a' });

            await expect(repository.transaction(async (tx) => {
                expect(await tx.removeById(row.id)).toBe(true);

                throw new Error('foo');
            })).rejects.toThrow('foo');

            expect(repository.getAll()).toEqual([row]);
        });

        it('should open no transaction without an override, or with load: false', async () => {
            const plain = build();
            const tracked = new TrackedRepository();
            const plainTransaction = vi.spyOn(plain, 'transaction');
            const trackedTransaction = vi.spyOn(tracked, 'transaction');
            const [a, b] = plain.seed([{ name: 'a' }, { name: 'b' }]);
            const { id } = tracked.seed({ name: 'c' });

            await plain.remove(a!);
            expect(await plain.removeById(b!.id)).toBe(true);
            expect(await tracked.removeById(id, { load: false })).toBe(true);

            expect(plainTransaction).not.toHaveBeenCalled();
            expect(trackedTransaction).not.toHaveBeenCalled();
            expect(plain.getAll()).toEqual([]);
        });
    });

    describe('removeManyBy', () => {
        it('should run the hook for each matching row', async () => {
            const repository = new TrackedRepository();

            repository.seed([{ name: 'a', scopeId: 'x' }, { name: 'b', scopeId: 'x' }, { name: 'c' }]);

            expect(await repository.removeManyBy({ scopeId: 'x' })).toBe(2);
            expect(repository.removed.map((entity) => entity.name)).toEqual(['a', 'b']);
            expect(repository.getAll().map((entity) => entity.name)).toEqual(['c', 'removed:a', 'removed:b']);
        });

        it('should keep every row when the hook throws', async () => {
            const repository = new TrackedRepository();

            repository.seed([{ name: 'a', scopeId: 'x' }, { name: 'locked', scopeId: 'x' }]);

            await expect(repository.removeManyBy({ scopeId: 'x' })).rejects.toThrow('locked');
            expect(repository.getAll().map((entity) => entity.name)).toEqual(['a', 'locked']);
        });

        it('should not run the hook without a read', async () => {
            const repository = new TrackedRepository();

            repository.seed([{ name: 'locked' }]);

            expect(await repository.removeManyBy({ name: 'locked' }, { load: false })).toBe(1);
            expect(repository.removed).toEqual([]);
            expect(repository.getAll()).toEqual([]);
        });
    });

    describe('upsert', () => {
        it('should reset what the entity leaves out to its default', async () => {
            const repository = new MemoryEntityRepository<{
                id: string, 
                name: string, 
                status?: string 
            }>({
                defaults: { status: 'active' },
                uniqueProperties: [['name']],
            });
            const { id } = repository.seed({ name: 'a', status: 'closed' });

            expect(await repository.upsert({ id: randomUUID(), name: 'a' }, { by: ['name'] })).toEqual({
                id,
                name: 'a',
                status: 'active',
            });
        });

        it('should read a property the key leaves out as its default', async () => {
            const repository = new MemoryEntityRepository<{
                id: string,
                name: string,
                market: string
            }>({
                defaults: { market: 'main' },
                uniqueProperties: [['name', 'market']],
            });
            const { id } = await repository.upsert(repository.create({ name: 'a' }), { by: ['name', 'market'] });

            expect(await repository.upsert(repository.create({ name: 'a' }), { by: ['name', 'market'] })).toMatchObject({ id });
            expect(repository.getAll()).toHaveLength(1);
        });
    });

    it('should refuse a new row without a property of its composite key with a validation error', async () => {
        const repository = new MemoryEntityRepository<{ a: string, b?: string }>({ primaryProperties: ['a', 'b'] });

        await expect(repository.insert({ a: 'x' })).rejects.toMatchObject({ code: 'ENTITY_VALIDATION', property: 'b' });
    });

    it('should tell the values of a unique key apart, and read its name as it is', async () => {
        const patterns = new MemoryEntityRepository<{ id: string, key: RegExp }>({ isId: () => true, uniqueProperties: [['key']] });

        await patterns.insert({ id: 'a', key: /a/ });
        await patterns.insert({ id: 'b', key: /b/ });
        await expect(patterns.insert({ id: 'c', key: /a/ })).rejects.toBeInstanceOf(EntityConflictError);

        const dotted = new MemoryEntityRepository<Record<string, any>>({ isId: () => true, uniqueProperties: [['a.b']] });

        await dotted.insert({ id: 'nested', a: { b: 1 } });
        await dotted.upsert({ id: 'literal', 'a.b': 1 }, { by: ['a.b'] });
        expect(dotted.getAll()).toHaveLength(2);
    });

    // takes minutes when a write reads every row
    it.each([false, true])('should write many rows by their keys (store: %s)', async (isShared) => {
        type Item = {
            id: string, 
            key: string, 
            value?: number 
        };

        const repository = new MemoryEntityRepository<Item>({
            store: isShared ? new MemoryStore() : undefined,
            entity: 'item',
            isId: () => true,
            uniqueProperties: [['key']],
        });
        const rows: Item[] = Array.from({ length: 70_000 }, (_, index) => ({ id: `${index}`, key: `k${index}` }));

        await repository.upsertMany(rows, { by: ['key'] });
        await repository.saveMany(rows.map((row) => ({ ...row, value: 1 })));

        const [first, last] = [repository.getAll()[0], repository.getAll().at(-1)];

        expect(first).toEqual({ ...rows[0], value: 1 });
        expect(last).toEqual({ ...rows.at(-1), value: 1 });
        await expect(repository.insert({ id: 'x', key: 'k69999' })).rejects.toBeInstanceOf(EntityConflictError);
    }, 20_000);
});
