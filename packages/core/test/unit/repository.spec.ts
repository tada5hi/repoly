/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import {
    Query,
    and,
    defineFilters,
    elemMatch,
    eq,
    inArray,
    ne,
    not,
    or,
} from '@rapiq/core';
import type { ICondition } from '@rapiq/core';
import { 
    describe, 
    expect, 
    expectTypeOf, 
    it, 
} from 'vitest';
import type { IEntityRepository } from '../../src';
import {
    defineEntityFilters,
    defineEntityQuery,
    defineEntityRemovalFilters,
    dropUnmatchableIds,
    isUUID,
    resolveEntityPatch,
    resolveMergeData,
    resolveUpsertKey,
    splitUpsertEntities,
} from '../../src';

type Group = {
    id: string,
    name: string,
    users?: User[],
};

/** Refers to itself through the group, as entities with relations do. */
type User = {
    id: string,
    name: string,
    age: number | null,
    createdAt: Date,
    group?: Group | null,
};

interface IUserRepository extends IEntityRepository<User> {
    findActive(): Promise<User[]>,
}

const id = '019b0000-0000-7000-8000-00000000000a';

describe('src/repository', () => {
    describe('types', () => {
        it('should check the where and query inputs against the entity', () => {
            const calls = (users: IEntityRepository<User>) => [
                users.findOneBy({ id }),
                users.findManyBy({ name: ['a', 'b'], age: null }),
                users.findManyBy({ age: { $gte: 18 }, createdAt: new Date() }),
                users.findManyBy({ group: { name: 'a' } }),
                users.findManyBy({ 'group.name': 'a' }),
                users.findManyBy(or(eq('name', 'a'), ne<User>('group.name', 'b'))),
                users.findMany(),
                users.findMany(new Query()),
                users.findMany({
                    filters: { name: 'a' }, 
                    sorts: ['-name'], 
                    pagination: { limit: 1 }, 
                }),

                // @ts-expect-error no field of the entity
                users.findOneBy({ nmae: 'a' }),
                // @ts-expect-error the wrong type
                users.findOneBy({ name: 1 }),
                // @ts-expect-error the wrong type in an array
                users.findManyBy({ age: ['a'] }),
                // @ts-expect-error no field of the relation
                users.findManyBy({ group: { nmae: 'a' } }),
                // @ts-expect-error no field of the entity
                users.findMany({ filters: { nmae: 'a' } }),
                // @ts-expect-error the wrong type
                users.findMany({ filters: { name: 1 } }),
                // @ts-expect-error no parameter of a query
                users.findMany({ filter: { name: 'a' } }),
            ];

            expect(calls).toBeTypeOf('function');
        });

        it('should keep a typed repository assignable to an untyped one', () => {
            expectTypeOf<IEntityRepository<User>>().toExtend<IEntityRepository>();
            expectTypeOf<IUserRepository>().toExtend<IEntityRepository>();
            expectTypeOf<IUserRepository>().toExtend<IEntityRepository<User>>();
        });
    });

    describe('defineEntityFilters', () => {
        it('should answer the filters of a record and of a condition', () => {
            expect(defineEntityFilters<User>({ name: 'a', group: { name: ['b', null] } }))
                .toEqual(and(eq('name', 'a'), inArray('group.name', ['b', null])));
            expect(defineEntityFilters(eq('name', 'a'))).toEqual(and(eq('name', 'a')));
            expect(defineEntityFilters({}).value).toEqual([]);

            const filters = or(eq('name', 'a'));

            expect(defineEntityFilters(filters)).toBe(filters);
        });

        it.each<[string, Record<string, any>, string]>([
            ['a value', { name: undefined }, 'name'],
            ['a nested value', { group: { name: undefined } }, 'group.name'],
            ['the operand of an operator', { age: { $gte: 1, $lt: undefined } }, 'age'],
            ['a member of an array', { name: ['a', undefined] }, 'name'],
            ['a member of an operator', { name: { $in: [undefined] } }, 'name'],
            ['a value of an element', { users: { $elemMatch: { name: undefined } } }, 'users.name'],
            ['a condition on an element', { users: { $elemMatch: eq('name', undefined) } }, 'users.name'],
        ])('should refuse a record with %s that is undefined', (_label, where, field) => {
            expect(() => defineEntityFilters(where)).toThrow(TypeError);
            expect(() => defineEntityFilters(where)).toThrow(`The condition on ${field} is undefined.`);
        });

        it.each<[string, ICondition, string]>([
            ['a leaf', eq('name', undefined), 'name'],
            ['a member of a list', not(inArray('name', ['a', undefined])), 'name'],
            ['a condition on an element', elemMatch('users', and(eq('name', undefined))), 'users.name'],
        ])('should refuse a condition with %s that is undefined', (_label, where, field) => {
            expect(() => defineEntityFilters(where)).toThrow(TypeError);
            expect(() => defineEntityFilters(where)).toThrow(`The condition on ${field} is undefined.`);
        });

        it('should refuse what rapiq would drop', () => {
            // each of them would answer rows the caller did not ask for
            for (const where of [
                { group: {} },
                { age: {} },
                { users: { $elemMatch: {} } },
                or(),
                not(),
                not(and()),
                and(eq('name', 'a'), or()),
                and(eq('name', 'a'), undefined as unknown as ICondition),
            ]) {
                expect(() => defineEntityFilters(where)).toThrow(TypeError);
            }

            // true, which changes nothing in a conjunction
            expect(() => defineEntityFilters(and(eq('name', 'a'), and()))).not.toThrow();
        });
    });

    describe('defineEntityFilters with a value from outside', () => {
        it('should never read the value of a built condition as operators', () => {
            for (const where of [
                eq('name', { $ne: 'a' }),
                inArray('name', ['a', { $ne: 'a' }]),
                { name: { $eq: { $ne: 'a' } } },
            ]) {
                expect(() => defineEntityFilters(where)).toThrow(TypeError);
                expect(() => defineEntityFilters(where)).toThrow('The value of the condition on name holds operators.');
            }

            // the document of a JSON column
            expect(() => defineEntityFilters(eq('name', { a: 1 }))).not.toThrow();
        });

        it('should refuse what is neither a record nor a condition', () => {
            for (const where of [
                new Date(),
                new Map([['name', 'a']]),
                Promise.resolve({ name: 'a' }),
                [],
                'name',
                null,
                undefined,
            ]) {
                expect(() => defineEntityFilters(where as Record<string, any>)).toThrow(TypeError);
            }

            expect(() => defineEntityQuery(Promise.resolve(new Query()) as Record<string, any>)).toThrow(TypeError);
            expect(defineEntityFilters(Object.assign(Object.create(null), { name: 'a' }))).toEqual(and(eq('name', 'a')));
        });
    });

    describe('defineEntityQuery', () => {
        it('should pass a ready query on and build one from an input', () => {
            const query = new Query();

            expect(defineEntityQuery(query)).toBe(query);
            expect(defineEntityQuery().filters.value).toEqual([]);

            const built = defineEntityQuery<User>({ filters: { name: 'a' }, pagination: { limit: 1 } });

            expect(built.filters).toEqual(defineFilters({ name: 'a' }));
            expect(built.pagination.limit).toBe(1);
        });

        it('should refuse an undefined value of the filters', () => {
            expect(() => defineEntityQuery({ filters: { name: undefined } })).toThrow(TypeError);
            expect(() => defineEntityQuery({ filters: undefined })).not.toThrow();
        });
    });

    describe('dropUnmatchableIds', () => {
        const drop = (condition: ICondition, column = 'id') => (
            dropUnmatchableIds(defineEntityFilters(condition), column, isUUID)
        );

        it('should answer nothing for an id no row can have', () => {
            expect(drop(eq('id', 'foo'))).toBeUndefined();
            expect(drop(inArray('id', ['foo', 'bar']))).toBeUndefined();
            expect(drop(inArray('id', []))).toBeUndefined();
            expect(drop(and(eq('name', 'a'), and(eq('id', 'foo'))))).toBeUndefined();
            expect(drop(eq('code', 'foo'), 'code')).toBeUndefined();
        });

        it('should drop the ids no row can have from a list', () => {
            expect(drop(and(inArray('id', ['foo', id]), eq('name', 'a'))))
                .toEqual(and(inArray('id', [id]), eq('name', 'a')));
        });

        it('should leave every other condition alone', () => {
            for (const condition of [
                and(eq('id', id)),
                and(eq('id', null)),
                and(eq('name', 'foo')),
                and(ne('id', 'foo')),
                or(eq('id', 'foo'), eq('name', 'a')),
                not(eq('id', 'foo')),
            ]) {
                expect(drop(condition)).toBe(condition);
            }

            // a composite key has no single column to check
            const condition = and(eq('id', 'foo'));

            expect(dropUnmatchableIds(condition, undefined, isUUID)).toBe(condition);
        });
    });

    describe('resolveEntityPatch', () => {
        const isProperty = (property: string) => ['name', 'age', 'name.first'].includes(property);

        it('should answer the properties that are defined', () => {
            expect(resolveEntityPatch<User>({
                name: 'a',
                age: null,
                createdAt: undefined,
            }, isProperty)).toEqual({ name: 'a', age: null });
            expect(resolveEntityPatch<User>({}, isProperty)).toEqual({});
        });

        it('should take an instance of a class', () => {
            class Patch {
                name = 'a';
            }

            expect(resolveEntityPatch<User>(new Patch(), isProperty)).toEqual({ name: 'a' });
        });

        it.each([
            ['a property that is refused', { id }],
            ['a path', { 'name.first': 'a' }],
            ['the object of a relation', { group: { id, name: 'a' } }],
            ['a list', ['name']],
            ['null', null],
            ['text', 'name'],
            ['a function as a value', { name: () => 'a' }],
            ['a class as a value', { name: Date }],
        ])('should refuse %s', (_name, patch) => {
            expect(() => resolveEntityPatch(patch as never, isProperty)).toThrow(TypeError);
        });

        it('should refuse the prototype as a property, whatever isProperty answers', () => {
            const patch = JSON.parse('{"name":"a","__proto__":{"role":"admin"}}');

            expect(() => resolveEntityPatch(patch, () => true)).toThrow(TypeError);
        });
    });

    describe('defineEntityRemovalFilters', () => {
        it('should answer the filters of a condition', () => {
            expect(defineEntityRemovalFilters<User>({ name: 'a' })).toEqual(defineEntityFilters<User>({ name: 'a' }));
        });

        it.each([
            ['an empty record', {}],
            ['an empty group', and()],
            ['groups that hold nothing', and(and(), and())],
            ['an undefined value', { name: undefined }],
        ])('should refuse %s', (_name, where) => {
            expect(() => defineEntityRemovalFilters(where)).toThrow(TypeError);
        });
    });

    describe('resolveUpsertKey', () => {
        const unique = [['name', 'scopeId'], ['code']];

        it('should answer the primary key by default', () => {
            expect(resolveUpsertKey(undefined, ['id'], unique)).toEqual(['id']);
        });

        it('should answer a declared key in its own order', () => {
            expect(resolveUpsertKey(['scopeId', 'name'], ['id'], unique)).toEqual(['name', 'scopeId']);
            expect(resolveUpsertKey(['id'], ['id'], unique)).toEqual(['id']);
        });

        it.each([[['name']], [['name', 'name']], [['name', 'code']], [[]]])('should refuse %s', (by) => {
            expect(() => resolveUpsertKey(by, ['id'], unique)).toThrow(TypeError);
        });

        it('should refuse an entity without a primary key', () => {
            expect(() => resolveUpsertKey(undefined, [], unique)).toThrow(TypeError);
            expect(() => resolveUpsertKey([], [], unique)).toThrow(TypeError);
        });
    });

    describe('splitUpsertEntities', () => {
        const split = (values: unknown[], size = 10) => splitUpsertEntities(values, size, (value) => [value]);

        it('should fill each statement up to the size, in order', () => {
            expect(split(['a', 'b', 'c'], 2)).toEqual([['a', 'b'], ['c']]);
            expect(split([])).toEqual([]);
        });

        it('should start another statement for a key it holds already, also in another case', () => {
            expect(split(['a', 'b', 'A', 'c', 'a'])).toEqual([['a', 'b'], ['A', 'c'], ['a']]);
            expect(split([1n, 1n])).toEqual([[1n], [1n]]);
            expect(split([1, '1'])).toEqual([[1], ['1']]);
            expect(split([{ a: 1, b: { c: 1, d: 2 } }, { b: { d: 2, c: 1 }, a: 1 }])).toHaveLength(2);
        });

        it('should write an entity whose key is not known alone', () => {
            const readKey = (value: string) => (value === '?' ? undefined : [value]);

            expect(splitUpsertEntities(['a', '?', 'b', 'c', 'b', '?', '?'], 10, readKey)).toEqual([['a'], ['?'], ['b', 'c'], ['b'], ['?'], ['?']]);
        });

        it('should let an unset key equal none', () => {
            expect(split([null, null, undefined])).toEqual([[null, null, undefined]]);
        });
    });
});

describe('resolveMergeData', () => {
    it('should answer the data as it is by default', () => {
        const data = { name: undefined };

        expect(resolveMergeData(data)).toBe(data);
        expect(resolveMergeData(data, { undefined: 'skip' })).toBe(data);
    });

    it('should clear what is undefined, but for a primary property', () => {
        const data = {
            id: undefined,
            name: undefined,
            value: 'a',
            scopeId: null,
        };

        expect(resolveMergeData(data, { undefined: 'clear' }, ['id'])).toEqual({
            id: undefined,
            name: null,
            value: 'a',
            scopeId: null,
        });
        expect(data.name).toBeUndefined();
    });
});
