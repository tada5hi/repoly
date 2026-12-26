/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import { randomUUID } from 'node:crypto';
import {
    Pagination,
    Query,
    and,
    defineFilters,
    eq,
    gt,
    gte,
    inArray,
    lt,
    ne,
    not,
    or,
} from '@rapiq/core';
import type { IEntityRepository } from 'repoly';
import { EntityConflictError, isUUID } from 'repoly';
import {
    afterEach,
    beforeEach,
    describe,
    expect,
    it,
} from 'vitest';
import type {
    ContractEntity,
    EntityRepositoryContractContext,
    EntityRepositoryContractSuiteOptions,
} from './types';

function buildData(data: Partial<ContractEntity> = {}): ContractEntity {
    return {
        id: randomUUID(),
        name: 'foo',
        scopeId: null,
        value: null,
        ...data,
    };
}

/** What is no id, built from the id of a stored row: a write by id refuses it. */
const NON_STRING_IDS: [name: string, build: (id: string) => unknown][] = [
    ['undefined', () => undefined],
    ['null', () => null],
    ['zero', () => 0],
    ['a number', () => 1],
    ['a boolean', () => true],
    ['a list', (id) => [id]],
    ['an object', (id) => ({ id })],
    ['an object that prints as the id', (id) => ({ toString: () => id })],
];

/**
 * Specify the behaviour `IEntityRepository` promises, for one implementation.
 */
export function defineEntityRepositoryContractSuite(options: EntityRepositoryContractSuiteOptions): void {
    describe(`entity repository contract: ${options.name}`, () => {
        let context: EntityRepositoryContractContext | undefined;
        let repository: IEntityRepository<ContractEntity>;

        const store = async (data?: Partial<ContractEntity>): Promise<ContractEntity> => {
            const entity = buildData(data);

            await repository.save(repository.create(entity));

            return entity;
        };

        const ids = (entities: ContractEntity[]) => entities.map((entity) => entity.id).sort();

        beforeEach(async () => {
            context = await options.setup();
            repository = context.repository;
        });

        afterEach(async () => {
            await context?.teardown?.();
            context = undefined;
        });

        describe('create & merge', () => {
            it('should create an entity without storing it', async () => {
                const data = buildData();
                const entity = repository.create(data);

                expect(entity).toEqual(data);
                expect(await repository.findOneById(data.id)).toBeNull();
            });

            it('should create no id', async () => {
                const entity = repository.create({ name: 'foo' });

                expect(entity.id).toBeUndefined();

                await repository.save(entity);

                expect(isUUID(entity.id)).toBe(true);
            });

            it('should merge data into an entity without storing it', async () => {
                const data = await store({ value: 'old' });
                const entity = await repository.findOneById(data.id);

                const merged = repository.merge(entity!, { value: 'new' });

                expect(merged).toEqual({ ...data, value: 'new' });
                expect(await repository.findOneById(data.id)).toEqual(data);
            });

            it('should clear what is undefined when it merges with { undefined: \'clear\' }', async () => {
                const data = await store({ scopeId: 'a', value: 'old' });
                const entity = await repository.findOneById(data.id);

                const merged = repository.merge(entity!, { id: undefined, value: undefined }, { undefined: 'clear' });

                // the key stays, and a property the data does not have
                expect(merged).toEqual({ ...data, value: null });

                await repository.save(merged);

                expect(await repository.findOneById(data.id)).toEqual({ ...data, value: null });
            });

            it('should skip undefined when it merges', async () => {
                const data = buildData({ scopeId: 'a', value: 'old' });

                const merged = repository.merge(repository.create(data), {
                    name: undefined,
                    scopeId: null,
                    value: 'new',
                });

                expect(merged).toEqual({
                    ...data,
                    scopeId: null,
                    value: 'new',
                });
            });
        });

        describe('save', () => {
            it('should insert an entity that is not stored', async () => {
                const data = buildData({ value: 'bar' });

                const saved = await repository.save(repository.create(data));

                expect(saved).toEqual(data);
                expect(await repository.findOneById(data.id)).toEqual(data);
            });

            it('should update a stored entity by id', async () => {
                const data = await store({ value: 'old' });
                const other = await store({ name: 'other' });

                const entity = await repository.findOneById(data.id);

                await repository.save(repository.merge(entity!, { name: 'bar', value: 'new' }));

                expect(await repository.findOneById(data.id)).toEqual({
                    ...data,
                    name: 'bar',
                    value: 'new',
                });
                expect(await repository.findOneById(other.id)).toEqual(other);
                expect(await repository.findManyBy({})).toHaveLength(2);
            });

            it('should keep the properties an update does not carry', async () => {
                const data = await store({ scopeId: 'a', value: 'old' });

                await repository.save(repository.create({ id: data.id, value: 'x' }));
                expect(await repository.findOneById(data.id)).toEqual({ ...data, value: 'x' });

                await repository.save(repository.create({
                    id: data.id,
                    name: undefined,
                    value: null,
                }));
                expect(await repository.findOneById(data.id)).toEqual({ ...data, value: null });
            });

            it('should hand back an entity that a second save stores without a change', async () => {
                const data = await store({ scopeId: 'a', value: 'old' });

                const saved = await repository.save(repository.create({ id: data.id, value: 'x' }));

                expect(saved).toEqual({ id: data.id, value: 'x' });
                expect(saved).not.toHaveProperty('scopeId');

                await repository.save(saved);

                expect(await repository.findOneById(data.id)).toEqual({ ...data, value: 'x' });
            });

            it('should store null for the properties a new row does not carry', async () => {
                const id = randomUUID();

                await repository.save(repository.create({ id, name: 'foo' }));

                expect(await repository.findOneById(id)).toEqual(buildData({ id }));
            });

            it('should hand back every property of a new entity without an id', async () => {
                const saved = await repository.save(repository.create({ name: 'foo' }));

                expect(saved).toEqual(buildData({ id: saved.id }));
                expect(await repository.findOneById(saved.id)).toEqual(saved);
            });

            it('should check the unique key of an update with the properties it does not carry', async () => {
                await store({ scopeId: 'a' });

                const data = await store({ name: 'bar', scopeId: 'a' });

                await expect(repository.save(repository.create({ id: data.id, name: 'foo' })))
                    .rejects.toBeInstanceOf(EntityConflictError);
                expect(await repository.findOneById(data.id)).toEqual(data);
            });

            it('should throw when an insert violates the unique key', async () => {
                const data = await store({ scopeId: 'a' });

                await expect(repository.save(repository.create(buildData({ scopeId: 'a' }))))
                    .rejects.toBeInstanceOf(EntityConflictError);
                expect(await repository.findManyBy({})).toEqual([data]);
            });

            it('should throw when an update violates the unique key', async () => {
                await store({ scopeId: 'a' });

                const data = await store({ name: 'bar', scopeId: 'a' });

                const entity = await repository.findOneById(data.id);

                await expect(repository.save(repository.merge(entity!, { name: 'foo' })))
                    .rejects.toBeInstanceOf(EntityConflictError);
                expect(await repository.findOneById(data.id)).toEqual(data);
            });
        });

        describe('insert', () => {
            it('should store an entity', async () => {
                const data = buildData({ value: 'bar' });

                const inserted = await repository.insert(repository.create(data));

                expect(inserted).toEqual(data);
                expect(await repository.findOneById(data.id)).toEqual(data);
            });

            it('should store and hand back null for the properties the entity does not carry', async () => {
                const id = randomUUID();

                const inserted = await repository.insert(repository.create({ id, name: 'foo' }));

                expect(inserted).toEqual(buildData({ id }));
                expect(await repository.findOneById(id)).toEqual(inserted);
            });

            it('should answer a copy and leave the entity it is handed as it was', async () => {
                const entity = Object.freeze(repository.create({ name: 'foo' }));
                const before = Object.entries(entity);

                const inserted = await repository.insert(entity);

                expect(inserted).not.toBe(entity);
                expect(Object.getPrototypeOf(inserted)).toBe(Object.getPrototypeOf(entity));
                expect(inserted).toEqual(buildData({ id: inserted.id }));
                expect(Object.entries(entity)).toEqual(before);
            });

            it('should throw on a stored id and leave the row unchanged', async () => {
                const data = await store({ value: 'old' });

                await expect(repository.insert(repository.create({
                    ...data,
                    name: 'bar',
                    value: 'new',
                }))).rejects.toBeInstanceOf(EntityConflictError);
                expect(await repository.findManyBy({})).toEqual([data]);
            });

            it('should throw when it violates the unique key', async () => {
                const data = await store({ scopeId: 'a' });

                await expect(repository.insert(repository.create(buildData({ scopeId: 'a' }))))
                    .rejects.toBeInstanceOf(EntityConflictError);
                expect(await repository.findManyBy({})).toEqual([data]);
            });

            it('should store equal keys when a property of the unique key is null', async () => {
                await store({ scopeId: null });
                await repository.insert(repository.create(buildData({ scopeId: null })));

                expect(await repository.findManyBy({ name: 'foo' })).toHaveLength(2);
            });
        });

        describe('checkUniqueness', () => {
            it('should pass for a new row with a free key', async () => {
                await store({ scopeId: 'a' });

                await expect(repository.checkUniqueness({ name: 'foo', scopeId: 'b' }))
                    .resolves.toBeUndefined();
            });

            it('should throw for a new row with a taken key', async () => {
                await store({ scopeId: 'a' });

                await expect(repository.checkUniqueness({ name: 'foo', scopeId: 'a' }))
                    .rejects.toBeInstanceOf(EntityConflictError);
            });

            it('should compare null as equal in a partly null key', async () => {
                const data = await store({ scopeId: null });
                const existing = await repository.findOneById(data.id);

                await expect(repository.checkUniqueness({ name: 'foo', scopeId: null }))
                    .rejects.toBeInstanceOf(EntityConflictError);
                // a property that is not given is null
                await expect(repository.checkUniqueness({ name: 'foo' }))
                    .rejects.toBeInstanceOf(EntityConflictError);
                await expect(repository.checkUniqueness({ name: 'foo', scopeId: 'a' }))
                    .resolves.toBeUndefined();
                await expect(repository.checkUniqueness({ name: 'foo' }, existing!))
                    .resolves.toBeUndefined();
            });

            it('should pass for an update that keeps its own key', async () => {
                const data = await store({ scopeId: 'a' });
                const existing = await repository.findOneById(data.id);

                await expect(repository.checkUniqueness({ name: 'foo', value: 'new' }, existing!))
                    .resolves.toBeUndefined();
            });

            it('should throw for an update that takes the key of another row', async () => {
                await store({ scopeId: 'a' });

                const data = await store({ name: 'bar', scopeId: 'a' });
                const existing = await repository.findOneById(data.id);

                // scopeId is taken from the existing row
                await expect(repository.checkUniqueness({ name: 'foo' }, existing!))
                    .rejects.toBeInstanceOf(EntityConflictError);
            });
        });

        describe('find', () => {
            it('should answer null for a missing row', async () => {
                await store();

                expect(await repository.findOneById(randomUUID())).toBeNull();
                expect(await repository.findOneByName('missing')).toBeNull();
                expect(await repository.findOneByIdOrName(randomUUID())).toBeNull();
                expect(await repository.findOneByIdOrName('missing')).toBeNull();
                expect(await repository.findOneBy({ name: 'missing' })).toBeNull();
            });

            it('should find by name without a scope', async () => {
                const data = await store({ scopeId: 'a' });

                await store({ name: 'bar' });

                expect(await repository.findOneByName('foo')).toEqual(data);
            });

            it('should narrow a lookup by name to the scope', async () => {
                const open = await store({ scopeId: null });
                const a = await store({ scopeId: 'a' });
                const b = await store({ scopeId: 'b' });

                expect(await repository.findOneByName('foo', { scope: { scopeId: 'a' } })).toEqual(a);
                expect(await repository.findOneByName('foo', { scope: { scopeId: 'b' } })).toEqual(b);
                expect(await repository.findOneByName('foo', { scope: { scopeId: null } })).toEqual(open);
                expect(await repository.findOneByName('foo', { scope: { scopeId: 'c' } })).toBeNull();
            });

            it('should match nothing with an undefined scope value', async () => {
                await store({ scopeId: null });
                await store({ scopeId: 'a' });

                const options = { scope: { scopeId: undefined } };

                expect(await repository.findOneByName('foo', options)).toBeNull();
                expect(await repository.findOneByIdOrName('foo', options)).toBeNull();
            });

            it('should refuse a scope property that is not configured', async () => {
                await store({ value: 'x' });

                const options = { scope: { value: 'x' } };

                await expect(repository.findOneByName('foo', options)).rejects.toThrow(TypeError);
                await expect(repository.findOneByName('foo', options)).rejects.toThrow(/value is no scope property/);
                await expect(repository.findOneByIdOrName('foo', options)).rejects.toThrow(TypeError);
            });

            it('should refuse an undefined value of a condition', async () => {
                await store();

                for (const where of [{ id: undefined }, { name: 'foo', scopeId: undefined }, { id: 'foo', scopeId: undefined }]) {
                    const key = 'scopeId' in where ? 'scopeId' : 'id';

                    await expect(repository.findOneBy(where)).rejects.toThrow(TypeError);
                    await expect(repository.findOneBy(where)).rejects.toThrow(`The condition on ${key} is undefined.`);
                    await expect(repository.findManyBy(where)).rejects.toThrow(TypeError);
                    await expect(repository.findManyBy(where)).rejects.toThrow(`The condition on ${key} is undefined.`);
                }
            });

            it('should refuse an undefined id', async () => {
                await store();

                await expect(repository.findOneById(undefined as unknown as string)).rejects.toThrow(TypeError);
            });

            it('should match nothing with an id no row can have', async () => {
                const data = await store();

                expect(await repository.findOneById('foo')).toBeNull();
                expect(await repository.findOneBy({ id: 'foo' })).toBeNull();
                expect(await repository.findOneBy({ id: ['foo'] })).toBeNull();
                expect(await repository.findManyBy({ id: 'foo' })).toEqual([]);
                expect(await repository.findManyBy({ id: ['foo', data.id] })).toEqual([data]);
                expect(await repository.findManyBy({ id: [] })).toEqual([]);
            });

            it('should find by id or name', async () => {
                const data = await store({ scopeId: 'a' });

                expect(await repository.findOneByIdOrName(data.id)).toEqual(data);
                expect(await repository.findOneByIdOrName('foo')).toEqual(data);
            });

            it('should apply the scope to the name and not to the id', async () => {
                const data = await store({ scopeId: 'a' });

                expect(await repository.findOneByIdOrName(data.id, { scope: { scopeId: 'b' } })).toEqual(data);
                expect(await repository.findOneByIdOrName('foo', { scope: { scopeId: 'b' } })).toBeNull();
                expect(await repository.findOneByIdOrName('foo', { scope: { scopeId: 'a' } })).toEqual(data);
            });

            it('should fall back to the name when it is shaped like a uuid', async () => {
                const name = randomUUID();
                const data = await store({ name, scopeId: 'a' });

                expect(await repository.findOneByIdOrName(name)).toEqual(data);
                expect(await repository.findOneByIdOrName(name, { scope: { scopeId: 'b' } })).toBeNull();
            });

            it('should prefer the id over a name of the same value', async () => {
                const data = await store();

                await store({ name: data.id });

                expect(await repository.findOneByIdOrName(data.id)).toEqual(data);
            });

            it('should find by every property of the condition', async () => {
                const data = await store({ scopeId: 'a', value: '1' });

                await store({ scopeId: 'b', value: '1' });

                expect(await repository.findOneBy({ scopeId: 'a', value: '1' })).toEqual(data);
                expect(await repository.findManyBy({ scopeId: 'a', value: '1' })).toEqual([data]);
                expect(await repository.findOneBy({ scopeId: 'a', value: '2' })).toBeNull();
                expect(await repository.findManyBy({ scopeId: 'a', value: '2' })).toEqual([]);
            });

            it('should match an unset property with null', async () => {
                const data = await store({ scopeId: null });

                await store({ scopeId: 'a' });

                expect(await repository.findManyBy({ scopeId: null })).toEqual([data]);
                expect(await repository.findOneBy({ scopeId: null })).toEqual(data);
            });

            it('should match any value of an array', async () => {
                const a = await store({ name: 'a' });
                const b = await store({ name: 'b' });

                await store({ name: 'c' });

                expect(ids(await repository.findManyBy({ name: ['a', 'b', 'd'] }))).toEqual(ids([a, b]));
                expect(await repository.findManyBy({ name: [] })).toEqual([]);
            });

            it('should match null as a value of an array', async () => {
                const open = await store({ scopeId: null });
                const data = await store({ scopeId: 'a' });

                await store({ scopeId: 'b' });

                expect(ids(await repository.findManyBy({ scopeId: ['a', null] }))).toEqual(ids([open, data]));
            });

            it('should match by the operators of a record', async () => {
                await store({ name: 'a', value: '1' });

                const data = await store({ name: 'b', value: '2' });

                expect(await repository.findManyBy({ value: { $gt: '1' } })).toEqual([data]);
                expect(await repository.findOneBy({ name: { $ne: 'a' }, value: { $in: ['1', '2'] } })).toEqual(data);
            });

            it('should match by a built condition', async () => {
                const a = await store({ name: 'a', value: '1' });
                const b = await store({
                    name: 'b', 
                    scopeId: 'x', 
                    value: '2', 
                });
                const c = await store({ name: 'c', scopeId: 'y' });

                expect(await repository.findOneBy(eq('name', 'a'))).toEqual(a);
                expect(await repository.findOneBy(eq('name', 'd'))).toBeNull();
                expect(ids(await repository.findManyBy(inArray('name', ['a', 'c'])))).toEqual(ids([a, c]));
                expect(ids(await repository.findManyBy(or(eq('name', 'a'), eq('scopeId', 'x'))))).toEqual(ids([a, b]));
                expect(await repository.findManyBy(and(or(eq('name', 'a'), eq('name', 'b')), eq('scopeId', 'x'))))
                    .toEqual([b]);
                expect(await repository.findManyBy(eq('value', null))).toEqual([c]);
                expect(await repository.findManyBy(defineFilters({ name: 'c' }))).toEqual([c]);
                expect(await repository.findManyBy(and())).toHaveLength(3);
            });

            it('should match an unset property with a negated condition', async () => {
                const open = await store({ scopeId: null });
                const b = await store({ scopeId: 'b' });

                await store({ scopeId: 'a' });

                expect(ids(await repository.findManyBy(ne('scopeId', 'a')))).toEqual(ids([open, b]));
                expect(ids(await repository.findManyBy(not(eq('scopeId', 'a'))))).toEqual(ids([open, b]));
            });

            it('should match a range, which an unset property is never in', async () => {
                await store({ name: 'a', value: '1' });

                const b = await store({ name: 'b', value: '2' });
                const c = await store({ name: 'c', value: '3' });

                await store({ name: 'd', value: null });

                expect(await repository.findManyBy(and(gt('value', '1'), lt('value', '3')))).toEqual([b]);
                expect(ids(await repository.findManyBy(gte('value', '2')))).toEqual(ids([b, c]));
            });

            it('should refuse an undefined value of a built condition', async () => {
                await store();

                for (const where of [
                    eq('scopeId', undefined),
                    inArray('scopeId', ['a', undefined]),
                    and(eq('name', 'foo'), or(eq('name', 'bar'), not(eq('scopeId', undefined)))),
                    and(eq('id', 'foo'), eq('scopeId', undefined)),
                ]) {
                    await expect(repository.findOneBy(where)).rejects.toThrow(TypeError);
                    await expect(repository.findManyBy(where)).rejects.toThrow('The condition on scopeId is undefined.');
                }
            });

            it('should refuse a condition that would match every row for lack of an operand', async () => {
                await store();

                for (const where of [
                    { value: {} },
                    { value: { $gt: undefined } },
                    { scopeId: ['a', undefined as unknown as string] },
                    or(),
                    not(and()),
                ]) {
                    await expect(repository.findOneBy(where)).rejects.toThrow(TypeError);
                    await expect(repository.findManyBy(where)).rejects.toThrow(TypeError);
                }
            });

            it('should never read the value of a built condition as operators', async () => {
                await store();

                for (const where of [eq('name', { $ne: 'x' }), inArray('name', [{ $ne: 'x' }])]) {
                    await expect(repository.findOneBy(where)).rejects.toThrow(TypeError);
                    await expect(repository.findManyBy(where)).rejects.toThrow(TypeError);
                }
            });

            it('should refuse a condition that is neither a record nor built', async () => {
                await store();

                for (const where of [new Date(), new Map([['name', 'x']]), Promise.resolve({ name: 'x' })]) {
                    await expect(repository.findOneBy(where as {})).rejects.toThrow(TypeError);
                    await expect(repository.findManyBy(where as {})).rejects.toThrow(TypeError);
                }
            });

            it('should refuse an id no row can have where it is not required', async () => {
                const data = await store();

                for (const where of [
                    or(eq('id', 'foo'), eq('name', 'foo')),
                    and(eq('name', 'foo'), or(inArray('id', [data.id, 'foo']), eq('name', 'foo'))),
                    not(eq('id', 'foo')),
                    ne('id', 'foo'),
                    { id: { $nin: ['foo'] } },
                ]) {
                    await expect(repository.findOneBy(where)).rejects.toThrow();
                    await expect(repository.findManyBy(where)).rejects.toThrow();
                }

                expect(await repository.findManyBy(or(eq('id', data.id), eq('name', 'x')))).toEqual([data]);
            });

            it('should match nothing with a built condition that requires an id no row can have', async () => {
                const data = await store();

                expect(await repository.findOneBy(eq('id', 'foo'))).toBeNull();
                expect(await repository.findManyBy(and(eq('name', 'foo'), and(eq('id', 'foo'))))).toEqual([]);
                expect(await repository.findManyBy(inArray('id', ['foo', data.id]))).toEqual([data]);
                expect(await repository.findManyBy(inArray('id', ['foo']))).toEqual([]);
            });
        });

        describe('findMany', () => {
            it('should return every row without a query', async () => {
                const data = await store();

                expect(await repository.findMany()).toEqual({ data: [data], meta: { total: 1 } });
            });

            it('should take a build input like a ready query', async () => {
                await store({ name: 'a', value: '1' });

                const b = await store({ name: 'b', value: '2' });
                const c = await store({ name: 'c', value: '3' });

                expect(await repository.findMany({
                    filters: { value: { $gt: '1' } },
                    sorts: ['-name'],
                    pagination: { limit: 1, offset: 0 },
                })).toEqual({
                    data: [c],
                    meta: {
                        total: 2,
                        limit: 1,
                        offset: 0,
                    },
                });
                expect((await repository.findMany({ filters: or(eq('name', 'b'), eq('name', 'd')) })).data).toEqual([b]);
                expect((await repository.findMany(new Query({ filters: defineFilters({ name: 'b' }) }))).data).toEqual([b]);
            });

            it('should refuse a grouped query', async () => {
                await store();

                await expect(repository.findMany({ groups: ['name'], aggregates: ['count'] })).rejects.toThrow();
                await expect(repository.findMany({ aggregates: ['count'] })).rejects.toThrow();
            });

            it('should refuse an undefined value of the filters of a build input', async () => {
                await store();

                await expect(repository.findMany({ filters: { scopeId: undefined } }))
                    .rejects.toThrow('The condition on scopeId is undefined.');
            });

            it('should return every row with the total', async () => {
                const a = await store({ name: 'a' });
                const b = await store({ name: 'b' });

                const { data, meta } = await repository.findMany(new Query());

                expect(ids(data)).toEqual(ids([a, b]));
                expect(meta.total).toEqual(2);
            });

            it('should apply the pagination and report it with the total', async () => {
                const stored = ids([
                    await store({ name: 'a' }),
                    await store({ name: 'b' }),
                    await store({ name: 'c' }),
                ]);

                const first = await repository.findMany(new Query({ pagination: new Pagination(2, 0) }));
                const last = await repository.findMany(new Query({ pagination: new Pagination(2, 2) }));

                expect(first.data).toHaveLength(2);
                expect(first.meta).toEqual({
                    total: 3,
                    limit: 2,
                    offset: 0,
                });
                expect(last.data).toHaveLength(1);
                expect(last.meta).toEqual({
                    total: 3,
                    limit: 2,
                    offset: 2,
                });
                expect(stored).toEqual(expect.arrayContaining(ids([...first.data, ...last.data])));
            });
        });

        describe('remove', () => {
            it('should remove a stored entity', async () => {
                const data = await store();
                const other = await store({ name: 'bar' });

                const entity = await repository.findOneById(data.id);

                await repository.remove(entity!);

                expect(await repository.findOneById(data.id)).toBeNull();
                expect(await repository.findManyBy({})).toEqual([other]);
            });

            it('should keep the id of the entity passed', async () => {
                const data = await store();
                const entity = await repository.findOneById(data.id);

                await repository.remove(entity!);

                expect(entity).toEqual(data);
            });

            it('should ignore an entity that is not stored', async () => {
                const data = await store();

                await expect(repository.remove(repository.create(buildData({ name: 'bar' }))))
                    .resolves.toBeUndefined();
                expect(await repository.findManyBy({})).toEqual([data]);
            });

            it('should ignore an entity with an id no row can have', async () => {
                const data = await store();
                const entity = repository.create(buildData({ id: 'foo' }));

                await expect(repository.remove(entity)).resolves.toBeUndefined();
                expect(entity.id).toEqual('foo');
                expect(await repository.findManyBy({})).toEqual([data]);
            });
        });

        describe('saveMany', () => {
            it('should insert and update entities, and answer them in their order', async () => {
                const stored = await store({
                    name: 'a', 
                    scopeId: 'x', 
                    value: 'old', 
                });
                const inserted = buildData({ name: 'b', value: '1' });

                const output = await repository.saveMany([
                    repository.create(inserted),
                    repository.create({ id: stored.id, name: 'c' }),
                    repository.create({ name: 'd' }),
                ]);

                expect(output.map((entity) => entity.name)).toEqual(['b', 'c', 'd']);
                expect(isUUID(output[2]!.id)).toBe(true);
                expect(await repository.findOneById(inserted.id)).toEqual(inserted);
                expect(await repository.findOneById(stored.id)).toEqual({ ...stored, name: 'c' });
                expect(await repository.findOneById(output[2]!.id)).toEqual(output[2]);
            });

            it('should leave a nullable property absent that an update did not carry', async () => {
                const a = await store({ name: 'a', value: '1' });
                const b = await store({ name: 'b', value: '2' });
                const entities = [a, b].map(({ id, name }) => repository.create({ id, name: `${name}!` }));

                await repository.saveMany(await repository.saveMany(entities));

                expect(await repository.findOneById(a.id)).toEqual({ ...a, name: 'a!' });
                expect(await repository.findOneById(b.id)).toEqual({ ...b, name: 'b!' });
            });

            it('should store none when one is refused', async () => {
                const taken = await store({ name: 'taken', scopeId: 'a' });
                const other = await store({ name: 'other', scopeId: 'a' });

                await expect(repository.saveMany([
                    repository.create({ ...other, value: 'new' }),
                    repository.create(buildData({ name: 'b', scopeId: 'a' })),
                    repository.create(buildData({ name: 'taken', scopeId: 'a' })),
                ])).rejects.toBeInstanceOf(EntityConflictError);

                expect(ids(await repository.findManyBy({}))).toEqual(ids([taken, other]));
                expect(await repository.findOneById(other.id)).toEqual(other);
            });

            it.each([1, 2, 100_000])('should store every entity with a chunk size of %s', async (chunkSize) => {
                const data = ['a', 'b', 'c'].map((name) => buildData({ name }));

                await repository.saveMany(data.map((entity) => repository.create(entity)), { chunkSize });

                expect(ids(await repository.findManyBy({}))).toEqual(ids(data));
            });

            it.each([0, -1, 1.5, NaN])('should refuse a chunk size of %s', async (chunkSize) => {
                await expect(repository.saveMany([repository.create(buildData())], { chunkSize })).rejects.toThrow(TypeError);
                expect(await repository.findManyBy({})).toEqual([]);
            });

            it('should do nothing without an entity', async () => {
                expect(await repository.saveMany([])).toEqual([]);
            });
        });

        describe('removeMany', () => {
            it.each([undefined, 1, 2, 10])('should remove the entities and keep their ids (chunk size %s)', async (chunkSize) => {
                const stored = [
                    await store({ name: 'a' }),
                    await store({ name: 'b' }),
                    await store({ name: 'c' }),
                ];
                const other = await store({ name: 'other' });
                const entities = await repository.findManyBy({ name: ['a', 'b', 'c'] });

                await repository.removeMany(entities, { chunkSize });

                expect(ids(entities)).toEqual(ids(stored));
                expect(await repository.findManyBy({})).toEqual([other]);
            });

            it('should ignore an entity that is not stored', async () => {
                const data = await store();
                const other = await store({ name: 'other' });

                await repository.removeMany([]);
                await repository.removeMany([
                    repository.create(buildData()),
                    repository.create({ name: 'other' }),
                    repository.create({ ...other, id: 'foo' }),
                    repository.create(data),
                ]);

                expect(await repository.findManyBy({})).toEqual([other]);
            });

            it.each([0, -1, 1.5, NaN])('should refuse a chunk size of %s', async (chunkSize) => {
                const data = await store();

                await expect(repository.removeMany([data], { chunkSize })).rejects.toThrow(TypeError);
                expect(await repository.findManyBy({})).toEqual([data]);
            });
        });

        describe('transaction', () => {
            it('should commit the writes and return the result of the callback', async () => {
                const updated = await store({ name: 'updated' });
                const removed = await store({ name: 'removed' });
                const data = buildData();

                const result = await repository.transaction(async (tx) => {
                    await tx.insert(tx.create(data));

                    const entity = await tx.findOneById(updated.id);

                    await tx.save(tx.merge(entity!, { value: 'new' }));
                    await tx.remove((await tx.findOneById(removed.id))!);

                    return 'done';
                });

                expect(result).toEqual('done');
                expect(await repository.findOneById(data.id)).toEqual(data);
                expect(await repository.findOneById(updated.id)).toEqual({ ...updated, value: 'new' });
                expect(await repository.findOneById(removed.id)).toBeNull();
            });

            it('should rethrow the error of the callback', async () => {
                const error = new Error('foo');

                await expect(repository.transaction(async () => {
                    throw error;
                })).rejects.toBe(error);
            });

            it('should undo every write when the callback throws', async () => {
                const updated = await store({ name: 'updated' });
                const removed = await store({ name: 'removed' });
                const error = new Error('foo');

                await expect(repository.transaction(async (tx) => {
                    await tx.insert(tx.create(buildData({ name: 'inserted' })));
                    await tx.save(tx.create(buildData({ name: 'saved' })));

                    const entity = await tx.findOneById(updated.id);

                    await tx.save(tx.merge(entity!, { value: 'new' }));
                    await tx.remove((await tx.findOneById(removed.id))!);

                    throw error;
                })).rejects.toBe(error);

                expect(ids(await repository.findManyBy({}))).toEqual(ids([updated, removed]));
                expect(await repository.findOneById(updated.id)).toEqual(updated);
                expect(await repository.findOneById(removed.id)).toEqual(removed);
            });

            it('should pass a repository of the same class that reads its own writes', async () => {
                const data = buildData();

                await repository.transaction(async (tx) => {
                    expect(tx.constructor).toBe(repository.constructor);

                    await tx.save(tx.create(data));

                    expect(await tx.findOneById(data.id)).toEqual(data);
                    expect(await tx.findOneByName('foo')).toEqual(data);
                });
            });

            it('should check the unique keys against its own writes', async () => {
                const removed = await store({ name: 'removed', scopeId: 'a' });

                await repository.transaction(async (tx) => {
                    await tx.insert(tx.create(buildData({ name: 'own', scopeId: 'a' })));
                    await tx.remove((await tx.findOneById(removed.id))!);

                    await expect(tx.checkUniqueness({ name: 'own', scopeId: 'a' }))
                        .rejects.toBeInstanceOf(EntityConflictError);
                    await expect(tx.checkUniqueness({ name: 'removed', scopeId: 'a' }))
                        .resolves.toBeUndefined();
                });
            });

            it('should go on after a conflict in a nested transaction that does not join', async () => {
                const first = buildData({ name: 'first', scopeId: 'a' });
                const last = buildData({ name: 'last', scopeId: 'a' });

                await repository.transaction(async (tx) => {
                    await tx.insert(tx.create(first));

                    await expect(tx.transaction(
                        (nested) => nested.insert(nested.create(buildData({ name: 'first', scopeId: 'a' }))),
                        { join: false },
                    )).rejects.toBeInstanceOf(EntityConflictError);

                    await tx.insert(tx.create(last));
                });

                expect(ids(await repository.findManyBy({}))).toEqual(ids([first, last]));
            });

            it('should share the writes of a nested transaction', async () => {
                const outer = buildData({ name: 'outer' });
                const inner = buildData({ name: 'inner' });

                await repository.transaction(async (tx) => {
                    await tx.save(tx.create(outer));

                    await tx.transaction(async (nested) => {
                        expect(await nested.findOneById(outer.id)).toEqual(outer);

                        await nested.save(nested.create(inner));
                    });

                    expect(await tx.findOneById(inner.id)).toEqual(inner);
                });

                expect(ids(await repository.findManyBy({}))).toEqual(ids([outer, inner]));
            });

            it('should keep the writes of a joined callback whose error the outer one catches', async () => {
                const inner = buildData({ name: 'inner' });
                const outer = buildData({ name: 'outer' });
                const error = new Error('foo');

                await repository.transaction(async (tx) => {
                    await expect(tx.transaction(async (nested) => {
                        await nested.save(nested.create(inner));

                        throw error;
                    })).rejects.toBe(error);

                    await tx.save(tx.create(outer));
                });

                expect(ids(await repository.findManyBy({}))).toEqual(ids([inner, outer]));
            });

            it('should write many entities in the transaction', async () => {
                const removed = await store({ name: 'removed' });
                const data = buildData({ name: 'a' });

                await repository.transaction(async (tx) => {
                    await tx.saveMany([tx.create(data)]);
                    await tx.removeMany([removed]);

                    expect(await tx.findManyBy({})).toEqual([data]);
                });

                expect(await repository.findManyBy({})).toEqual([data]);
            });

            it('should undo a write of many entities with the transaction', async () => {
                const data = await store({ name: 'a' });
                const error = new Error('foo');

                await expect(repository.transaction(async (tx) => {
                    await tx.saveMany([tx.create(buildData({ name: 'b' }))]);
                    await tx.removeMany([data]);

                    throw error;
                })).rejects.toBe(error);

                expect(await repository.findManyBy({})).toEqual([data]);
            });

            it('should undo a nested transaction with the outer one', async () => {
                const error = new Error('foo');

                await expect(repository.transaction(async (tx) => {
                    await tx.transaction(async (nested) => {
                        await nested.save(nested.create(buildData()));
                    });

                    throw error;
                })).rejects.toBe(error);

                expect(await repository.findManyBy({})).toEqual([]);
            });
        });

        describe('upsert', () => {
            it('should insert an entity that is not stored and answer it as it is stored', async () => {
                const data = buildData();
                const { id, name } = data;

                expect(await repository.upsert(repository.create({ id, name }))).toEqual(data);
                expect(await repository.findOneById(id)).toEqual(data);
            });

            it('should generate a missing id and leave the entity it is handed as it was', async () => {
                const entity = Object.freeze(repository.create({ name: 'foo' }));

                const stored = await repository.upsert(entity);

                expect(isUUID(stored.id)).toBe(true);
                expect(entity.id).toBeUndefined();
                expect(await repository.findManyBy({})).toEqual([stored]);
            });

            it('should replace the row of the primary key, also what the entity leaves out', async () => {
                const { id } = await store({ scopeId: 'a', value: 'old' });
                const other = await store({ name: 'other' });

                const stored = await repository.upsert(repository.create({
                    id, 
                    name: 'bar', 
                    value: undefined, 
                }));

                expect(stored).toEqual({
                    id,
                    name: 'bar',
                    scopeId: null,
                    value: null,
                });
                expect(await repository.findOneById(id)).toEqual(stored);
                expect(await repository.findOneById(other.id)).toEqual(other);
            });

            it('should replace the row of a unique key, which keeps its id', async () => {
                const { id } = await store({ scopeId: 'a', value: 'old' });

                const stored = await repository.upsert(
                    repository.create(buildData({ scopeId: 'a', value: 'new' })),
                    { by: ['scopeId', 'name'] },
                );

                expect(stored).toEqual({
                    id,
                    name: 'foo',
                    scopeId: 'a',
                    value: 'new',
                });
                expect(await repository.findManyBy({})).toEqual([stored]);
            });

            it('should insert an entity that leaves a property of the unique key unset', async () => {
                await store();

                await repository.upsert(repository.create(buildData()), { by: ['name', 'scopeId'] });

                expect(await repository.findManyBy({})).toHaveLength(2);
            });

            it('should throw when another key is taken, by an insert and by a replacement', async () => {
                const taken = await store({ scopeId: 'a' });
                const other = await store({ name: 'bar', scopeId: 'a' });

                for (const id of [randomUUID(), other.id]) {
                    await expect(repository.upsert(repository.create(buildData({ id, scopeId: 'a' }))))
                        .rejects.toBeInstanceOf(EntityConflictError);
                }

                // the row of the id has another name
                await expect(repository.upsert(
                    repository.create(buildData({
                        id: taken.id, 
                        name: 'new', 
                        scopeId: 'a', 
                    })),
                    { by: ['name', 'scopeId'] },
                )).rejects.toBeInstanceOf(EntityConflictError);

                expect(await repository.findOneById(taken.id)).toEqual(taken);
                expect(await repository.findOneById(other.id)).toEqual(other);
            });

            it.each([[['name']], [['name', 'scopeId', 'value']], [['name', 'name']], [['unknown']], [[]]])('should refuse to match by %s', async (by) => {
                const entity = repository.create(buildData());

                await expect(repository.upsert(entity, { by: by as 'name'[] })).rejects.toThrow(TypeError);
                await expect(repository.upsertMany([], { by: by as 'name'[] })).rejects.toThrow(TypeError);
                expect(await repository.findManyBy({})).toEqual([]);
            });

            it('should store one row for parallel calls with one key', async () => {
                const stored = await Promise.all(['1', '2', '3', '4'].map((value) => repository.upsert(
                    repository.create(buildData({ scopeId: 'a', value })),
                    { by: ['name', 'scopeId'] },
                )));

                expect(new Set(stored.map((entity) => entity.id)).size).toBe(1);
                expect(await repository.findManyBy({})).toHaveLength(1);
            });

            it('should write in a transaction, and undo it with that', async () => {
                const data = await store({ scopeId: 'a', value: 'old' });
                const error = new Error('foo');

                await expect(repository.transaction(async (tx) => {
                    await tx.upsert(tx.create({ ...data, value: 'new' }));
                    await tx.upsert(tx.create(buildData({ name: 'bar' })));

                    expect((await tx.findOneById(data.id))?.value).toBe('new');

                    throw error;
                })).rejects.toBe(error);

                expect(await repository.findManyBy({})).toEqual([data]);
            });
        });

        describe('upsertMany', () => {
            it('should insert and replace entities, and answer them in their order', async () => {
                const { id } = await store({ scopeId: 'a', value: 'old' });

                const stored = await repository.upsertMany([
                    repository.create(buildData({ name: 'x', scopeId: 'a' })),
                    repository.create(buildData({ scopeId: 'a', value: 'new' })),
                    repository.create({ name: 'y' }),
                ], { by: ['name', 'scopeId'] });

                expect(stored.map((entity) => entity.name)).toEqual(['x', 'foo', 'y']);
                expect(stored[1]).toEqual({
                    id,
                    name: 'foo',
                    scopeId: 'a',
                    value: 'new',
                });
                expect(ids(await repository.findManyBy({}))).toEqual(ids(stored));
            });

            it('should let the last entity of a key win', async () => {
                const stored = await repository.upsertMany(['1', '2', '3'].map((value) => (
                    repository.create(buildData({ scopeId: 'a', value }))
                )), { by: ['name', 'scopeId'] });

                expect(new Set(ids(stored)).size).toBe(1);
                expect(await repository.findManyBy({})).toEqual([stored[2]]);
            });

            it('should store none when one is refused', async () => {
                const taken = await store({ scopeId: 'a' });

                await expect(repository.upsertMany([
                    repository.create(buildData({ name: 'bar' })),
                    repository.create(buildData({ scopeId: 'a' })),
                ], { chunkSize: 1 })).rejects.toBeInstanceOf(EntityConflictError);

                expect(await repository.findManyBy({})).toEqual([taken]);
            });

            it('should write more entities than a chunk holds', async () => {
                const entities = Array.from({ length: 5 }, (_, index) => repository.create(buildData({ name: `${index}` })));

                expect(await repository.upsertMany(entities, { chunkSize: 2 })).toEqual(entities);
                expect(await repository.findManyBy({})).toHaveLength(5);
            });

            it('should do nothing without an entity', async () => {
                expect(await repository.upsertMany([])).toEqual([]);
            });

            it.each([0, -1, 1.5, NaN])('should refuse the chunk size %s', async (chunkSize) => {
                await expect(repository.upsertMany([], { chunkSize })).rejects.toThrow(TypeError);
            });
        });

        describe('removeManyBy', () => {
            it('should remove the rows that match, and answer how many', async () => {
                await store({ name: 'a', scopeId: 'x' });
                await store({ name: 'b', scopeId: 'x' });

                const kept = await store({ name: 'c', scopeId: 'y' });

                expect(await repository.removeManyBy({ scopeId: 'x' })).toBe(2);
                expect(await repository.removeManyBy({ scopeId: 'x' })).toBe(0);
                expect(await repository.findManyBy({})).toEqual([kept]);
            });

            it('should match by a built condition, with and without a read', async () => {
                await store({ name: 'a', scopeId: 'x' });
                await store({ name: 'b', scopeId: 'x' });

                const kept = await store({ name: 'c', scopeId: 'x' });

                expect(await repository.removeManyBy(or(eq('name', 'a'), eq('name', 'z')), { load: false })).toBe(1);
                expect(await repository.removeManyBy(and(eq('scopeId', 'x'), lt('name', 'c')))).toBe(1);
                expect(await repository.findManyBy({})).toEqual([kept]);
            });

            it('should match an unset property', async () => {
                await store({ name: 'a' });

                const kept = await store({ name: 'b', scopeId: 'x' });

                expect(await repository.removeManyBy({ scopeId: null })).toBe(1);
                expect(await repository.findManyBy({})).toEqual([kept]);
            });

            it('should refuse a condition that names nothing', async () => {
                const data = await store();

                for (const where of [{}, and(), and(and(), and()), defineFilters({}), { name: undefined }, or()]) {
                    await expect(repository.removeManyBy(where)).rejects.toThrow(TypeError);
                    await expect(repository.removeManyBy(where, { load: false })).rejects.toThrow(TypeError);
                }

                expect(await repository.findManyBy({})).toEqual([data]);
            });

            it('should remove nothing by an id no row can have', async () => {
                await store();

                expect(await repository.removeManyBy({ id: 'foo' })).toBe(0);
                expect(await repository.findManyBy({})).toHaveLength(1);
            });

            it('should undo the removal when the transaction fails', async () => {
                const data = await store();
                const error = new Error('foo');

                await expect(repository.transaction(async (tx) => {
                    expect(await tx.removeManyBy({ name: 'foo' })).toBe(1);
                    expect(await tx.findManyBy({})).toEqual([]);

                    throw error;
                })).rejects.toBe(error);

                expect(await repository.findManyBy({})).toEqual([data]);
            });
        });

        describe('updateById', () => {
            it('should set the properties of the patch and leave the others', async () => {
                const data = await store({ scopeId: 'a', value: 'old' });
                const other = await store({ name: 'other', value: 'old' });

                expect(await repository.updateById(data.id, { name: 'bar', value: 'new' })).toBe(true);

                expect(await repository.findOneById(data.id)).toEqual({
                    ...data,
                    name: 'bar',
                    value: 'new',
                });
                expect(await repository.findOneById(other.id)).toEqual(other);
            });

            it('should never insert', async () => {
                const data = await store();

                expect(await repository.updateById(randomUUID(), { name: 'bar' })).toBe(false);
                expect(await repository.findManyBy({})).toEqual([data]);
            });

            it('should answer true when the row holds the values already', async () => {
                const data = await store({ value: 'same' });

                expect(await repository.updateById(data.id, { name: data.name, value: 'same' })).toBe(true);
                expect(await repository.updateById(data.id, { value: 'same' })).toBe(true);
                expect(await repository.findOneById(data.id)).toEqual(data);
            });

            it('should leave an undefined property alone and set null', async () => {
                const data = await store({ scopeId: 'a', value: 'old' });

                expect(await repository.updateById(data.id, { scopeId: undefined, value: null })).toBe(true);
                expect(await repository.findOneById(data.id)).toEqual({ ...data, value: null });
            });

            it('should answer whether the row exists for a patch without a defined property', async () => {
                const data = await store({ value: 'old' });

                expect(await repository.updateById(data.id, {})).toBe(true);
                expect(await repository.updateById(data.id, { name: undefined, id: undefined })).toBe(true);
                expect(await repository.updateById(randomUUID(), {})).toBe(false);
                expect(await repository.updateById(randomUUID(), { value: undefined })).toBe(false);
                expect(await repository.findManyBy({})).toEqual([data]);
            });

            it('should answer false for an id no row can have', async () => {
                const data = await store();

                expect(await repository.updateById('foo', { name: 'bar' })).toBe(false);
                expect(await repository.updateById('foo', {})).toBe(false);
                expect(await repository.findManyBy({})).toEqual([data]);
            });

            it.each(NON_STRING_IDS)('should refuse %s as id before anything is written', async (_name, build) => {
                const data = await store();
                const id = build(data.id) as string;

                await expect(repository.updateById(id, { name: 'bar' })).rejects.toBeInstanceOf(TypeError);
                await expect(repository.updateById(id, {})).rejects.toBeInstanceOf(TypeError);
                expect(await repository.findManyBy({})).toEqual([data]);
            });

            it.each([
                ['the primary property', { id: randomUUID() }],
                ['the primary property next to another one', { name: 'bar', id: randomUUID() }],
                ['a property the entity does not have', { name: 'bar', foo: 'bar' }],
                ['the object of a relation', { name: 'bar', scope: { id: 'a' } }],
                ['a path', { name: 'bar', 'scope.id': 'a' }],
                ['an expression', { 'name = \'x\', value': 'bar' }],
                ['a function as a value', { name: () => 'bar' }],
                ['the prototype', JSON.parse('{"__proto__":{"value":"bar"}}')],
            ])('should refuse a patch that names %s before anything is written', async (_name, patch) => {
                const data = await store();

                await expect(repository.updateById(data.id, patch as Partial<ContractEntity>))
                    .rejects.toBeInstanceOf(TypeError);
                // also where no row has the id, or can have it
                await expect(repository.updateById(randomUUID(), patch as Partial<ContractEntity>))
                    .rejects.toBeInstanceOf(TypeError);
                await expect(repository.updateById('foo', patch as Partial<ContractEntity>))
                    .rejects.toBeInstanceOf(TypeError);
                expect(await repository.findManyBy({})).toEqual([data]);
            });

            it('should refuse a patch that is no object', async () => {
                const data = await store();

                await expect(repository.updateById(data.id, null as unknown as Partial<ContractEntity>))
                    .rejects.toBeInstanceOf(TypeError);
                await expect(repository.updateById(data.id, ['name'] as unknown as Partial<ContractEntity>))
                    .rejects.toBeInstanceOf(TypeError);
            });

            it('should throw when it violates the unique key', async () => {
                await store({ scopeId: 'a' });

                const data = await store({ name: 'bar', scopeId: 'a' });

                await expect(repository.updateById(data.id, { name: 'foo' })).rejects.toBeInstanceOf(EntityConflictError);
                expect(await repository.findOneById(data.id)).toEqual(data);
            });

            it.each([
                ['with a read of the entity', { load: true }],
                ['without one', { load: false }],
                ['by default', {}],
            ])('should answer and store the same %s', async (_name, options) => {
                await store({ scopeId: 'a' });

                const data = await store({
                    name: 'bar', 
                    scopeId: 'a', 
                    value: 'old', 
                });

                expect(await repository.updateById(data.id, { value: 'new', scopeId: undefined }, options)).toBe(true);
                expect(await repository.updateById(data.id, { value: 'new' }, options)).toBe(true);
                expect(await repository.updateById(data.id, {}, options)).toBe(true);
                expect(await repository.updateById(randomUUID(), { value: 'new' }, options)).toBe(false);
                expect(await repository.updateById(randomUUID(), {}, options)).toBe(false);
                expect(await repository.updateById('foo', { value: 'new' }, options)).toBe(false);

                await expect(repository.updateById(data.id, { id: randomUUID() }, options))
                    .rejects.toBeInstanceOf(TypeError);
                await expect(repository.updateById(0 as unknown as string, { value: 'new' }, options))
                    .rejects.toBeInstanceOf(TypeError);
                await expect(repository.updateById(data.id, { name: 'foo' }, options))
                    .rejects.toBeInstanceOf(EntityConflictError);

                expect(await repository.findOneById(data.id)).toEqual({ ...data, value: 'new' });
                expect(await repository.findManyBy({})).toHaveLength(2);

                const result = await repository.transaction(async (tx) => [
                    await tx.updateById(data.id, { value: null }, options),
                    (await tx.findOneById(data.id))?.value,
                ]);

                expect(result).toEqual([true, null]);
            });

            it('should update in a transaction, which reads what it wrote', async () => {
                const data = await store({ value: 'old' });

                const result = await repository.transaction(async (tx) => {
                    const updated = await tx.updateById(data.id, { value: 'new' });
                    const entity = await tx.findOneById(data.id);

                    return [updated, entity?.value];
                });

                expect(result).toEqual([true, 'new']);
                expect(await repository.findOneById(data.id)).toEqual({ ...data, value: 'new' });
            });

            it('should undo the update when the transaction fails', async () => {
                const data = await store({ value: 'old' });
                const error = new Error('foo');

                await expect(repository.transaction(async (tx) => {
                    await tx.updateById(data.id, { value: 'new' });

                    throw error;
                })).rejects.toBe(error);

                expect(await repository.findOneById(data.id)).toEqual(data);
            });
        });

        describe('removeById', () => {
            it('should remove the row and answer that it did', async () => {
                const data = await store();
                const other = await store({ name: 'bar' });

                expect(await repository.removeById(data.id)).toBe(true);

                expect(await repository.findOneById(data.id)).toBeNull();
                expect(await repository.findManyBy({})).toEqual([other]);
            });

            it('should answer false for a row that is not stored', async () => {
                const data = await store();

                expect(await repository.removeById(randomUUID())).toBe(false);
                expect(await repository.findManyBy({})).toEqual([data]);

                expect(await repository.removeById(data.id)).toBe(true);
                expect(await repository.removeById(data.id)).toBe(false);
            });

            it('should answer true to one of two callers that remove the same row', async () => {
                const data = await store();
                const other = await store({ name: 'bar' });

                const results = await Promise.all([
                    repository.removeById(data.id),
                    repository.removeById(data.id),
                    repository.removeById(data.id),
                ]);

                expect(results.filter((result) => result)).toHaveLength(1);
                expect(await repository.findManyBy({})).toEqual([other]);
            });

            it('should answer false for an id no row can have', async () => {
                const data = await store();

                expect(await repository.removeById('foo')).toBe(false);
                expect(await repository.findManyBy({})).toEqual([data]);
            });

            it.each(NON_STRING_IDS)('should refuse %s as id before anything is removed', async (_name, build) => {
                const data = await store();

                await expect(repository.removeById(build(data.id) as string)).rejects.toBeInstanceOf(TypeError);
                expect(await repository.findManyBy({})).toEqual([data]);
            });

            it.each([
                ['with a read of the entity', { load: true }],
                ['without one', { load: false }],
                ['by default', {}],
            ])('should answer and remove the same %s', async (_name, options) => {
                const data = await store();
                const other = await store({ name: 'bar' });
                const third = await store({ name: 'baz' });

                expect(await repository.removeById(randomUUID(), options)).toBe(false);
                expect(await repository.removeById('foo', options)).toBe(false);
                await expect(repository.removeById(0 as unknown as string, options)).rejects.toBeInstanceOf(TypeError);
                expect(await repository.removeById(data.id, options)).toBe(true);
                expect(await repository.removeById(data.id, options)).toBe(false);

                const results = await Promise.all([
                    repository.removeById(other.id, options),
                    repository.removeById(other.id, options),
                ]);

                expect(results.filter((result) => result)).toHaveLength(1);

                const result = await repository.transaction(async (tx) => [
                    await tx.removeById(third.id, options),
                    await tx.removeById(third.id, options),
                ]);

                expect(result).toEqual([true, false]);
                expect(await repository.findManyBy({})).toEqual([]);
            });

            it('should remove in a transaction, which reads what it removed', async () => {
                const data = await store();

                const result = await repository.transaction(async (tx) => {
                    const removed = await tx.removeById(data.id);

                    return [removed, await tx.findOneById(data.id), await tx.removeById(data.id)];
                });

                expect(result).toEqual([true, null, false]);
                expect(await repository.findManyBy({})).toEqual([]);
            });

            it('should undo the removal when the transaction fails', async () => {
                const data = await store();
                const error = new Error('foo');

                await expect(repository.transaction(async (tx) => {
                    await tx.removeById(data.id);

                    throw error;
                })).rejects.toBe(error);

                expect(await repository.findManyBy({})).toEqual([data]);
            });
        });
    });
}
