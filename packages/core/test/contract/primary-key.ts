/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import { randomUUID } from 'node:crypto';
import { Pagination, Query } from '@rapiq/core';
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
    ContractAssignmentEntity,
    ContractCodeEntity,
    EntityRepositoryPrimaryKeyContractContext,
    EntityRepositoryPrimaryKeyContractSuiteOptions,
} from './types';

/**
 * Specify that `IEntityRepository` takes the primary key from the entity: a
 * single property of another name than `id`, and a composite key.
 */
export function defineEntityRepositoryPrimaryKeyContractSuite(
    options: EntityRepositoryPrimaryKeyContractSuiteOptions,
): void {
    describe(`entity repository contract, primary key: ${options.name}`, () => {
        let context: EntityRepositoryPrimaryKeyContractContext | undefined;

        beforeEach(async () => {
            context = await options.setup();
        });

        afterEach(async () => {
            await context?.teardown?.();
            context = undefined;
        });

        describe('single property', () => {
            let codes: IEntityRepository<ContractCodeEntity>;

            const store = async (data: Partial<ContractCodeEntity> = {}): Promise<ContractCodeEntity> => {
                const entity = {
                    code: randomUUID(),
                    name: 'foo',
                    value: null,
                    ...data,
                };

                await codes.insert(codes.create(entity));

                return entity;
            };

            beforeEach(() => {
                codes = context!.codes;
            });

            it('should insert, then update by it on save', async () => {
                const code = randomUUID();
                const other = await store({ name: 'other' });

                await codes.save(codes.create({
                    code,
                    name: 'foo',
                    value: 'old',
                }));

                const saved = await codes.save(codes.create({ code, value: 'new' }));

                expect(saved).toEqual({ code, value: 'new' });
                expect(await codes.findOneById(code)).toEqual({
                    code,
                    name: 'foo',
                    value: 'new',
                });
                expect(await codes.findOneById(other.code)).toEqual(other);
                expect(await codes.findManyBy({})).toHaveLength(2);
            });

            it('should upsert by it, or by a unique key', async () => {
                const data = await store({ value: 'old' });

                const replaced = await codes.upsert(codes.create({ code: data.code, name: 'bar' }));

                expect(replaced).toEqual({
                    code: data.code,
                    name: 'bar',
                    value: null,
                });

                const renamed = await codes.upsert(codes.create({
                    code: randomUUID(),
                    name: 'bar',
                    value: 'new',
                }), { by: ['name'] });

                expect(renamed).toEqual({ ...replaced, value: 'new' });
                expect(await codes.findManyBy({})).toEqual([renamed]);
            });

            it('should generate a missing one on a write', async () => {
                for (const method of ['save', 'insert'] as const) {
                    const entity = await codes[method](codes.create({ name: method }));

                    expect(isUUID(entity.code)).toBe(true);
                    expect(entity).toEqual({
                        code: entity.code,
                        name: method,
                        value: null,
                    });
                    expect(await codes.findOneById(entity.code)).toEqual(entity);
                }
            });

            it('should throw on an insert of a stored one and leave the row unchanged', async () => {
                const data = await store();

                await expect(codes.insert(codes.create({ code: data.code, name: 'bar' })))
                    .rejects.toBeInstanceOf(EntityConflictError);
                expect(await codes.findManyBy({})).toEqual([data]);
            });

            it('should leave its own row out of a check of the unique keys', async () => {
                const data = await store({ name: 'a' });

                await store({ name: 'b' });

                const existing = await codes.findOneById(data.code);

                await expect(codes.checkUniqueness({ name: 'a' }, existing!)).resolves.toBeUndefined();
                await expect(codes.checkUniqueness({ name: 'b' }, existing!))
                    .rejects.toBeInstanceOf(EntityConflictError);

                await codes.save(codes.create({
                    code: data.code,
                    name: 'a',
                    value: 'new',
                }));
                await expect(codes.save(codes.create({ code: data.code, name: 'b' })))
                    .rejects.toBeInstanceOf(EntityConflictError);

                expect(await codes.findOneById(data.code)).toEqual({ ...data, value: 'new' });
            });

            it('should update by it, and refuse it in the patch', async () => {
                const data = await store({ value: 'old' });
                const other = await store({ name: 'other' });

                expect(await codes.updateById(data.code, { name: 'bar', value: 'new' })).toBe(true);
                expect(await codes.updateById(randomUUID(), { value: 'new' })).toBe(false);
                expect(await codes.updateById('foo', { value: 'new' })).toBe(false);
                await expect(codes.updateById(data.code, { code: randomUUID() })).rejects.toBeInstanceOf(TypeError);
                await expect(codes.updateById(data.code, { name: 'other' })).rejects.toBeInstanceOf(EntityConflictError);

                expect(await codes.findOneById(data.code)).toEqual({
                    ...data,
                    name: 'bar',
                    value: 'new',
                });
                expect(await codes.findOneById(other.code)).toEqual(other);
            });

            it('should remove by its value', async () => {
                const data = await store();
                const other = await store({ name: 'other' });

                expect(await codes.removeById('foo')).toBe(false);
                expect(await codes.removeById(randomUUID())).toBe(false);
                expect(await codes.removeById(data.code)).toBe(true);
                expect(await codes.removeById(data.code)).toBe(false);
                expect(await codes.findManyBy({})).toEqual([other]);
            });

            it('should remove by it and keep it on the entity passed', async () => {
                const data = await store();
                const other = await store({ name: 'bar' });
                const entity = await codes.findOneById(data.code);

                await codes.remove(entity!);

                expect(entity).toEqual(data);
                expect(await codes.findManyBy({})).toEqual([other]);
            });

            it('should ignore the removal of an entity without it', async () => {
                const data = await store();

                await codes.remove(codes.create({ name: data.name }));

                expect(await codes.findManyBy({})).toEqual([data]);
            });

            it('should find by it or the name', async () => {
                const data = await store();

                await store({ name: data.code });

                expect(await codes.findOneById(randomUUID())).toBeNull();
                expect(await codes.findOneByIdOrName(data.code)).toEqual(data);
                expect(await codes.findOneByIdOrName('foo')).toEqual(data);
            });

            it('should match nothing with a value it can not have', async () => {
                const data = await store();

                expect(await codes.findOneById('foo')).toBeNull();
                expect(await codes.findOneBy({ code: 'foo' })).toBeNull();
                expect(await codes.findManyBy({ code: ['foo', data.code] })).toEqual([data]);
                await expect(codes.remove(codes.create({ ...data, code: 'foo' }))).resolves.toBeUndefined();
                expect(await codes.findManyBy({})).toEqual([data]);
            });

            it('should count every row in findMany', async () => {
                await store({ name: 'a' });
                await store({ name: 'b' });
                await store({ name: 'c' });

                const { data, meta } = await codes.findMany(new Query({ pagination: new Pagination(2, 0) }));

                expect(data).toHaveLength(2);
                expect(meta.total).toBe(3);
            });
        });

        describe('composite', () => {
            let assignments: IEntityRepository<ContractAssignmentEntity>;

            const store = async (
                accountId: string,
                roleId: string,
                value: string | null = null,
            ): Promise<ContractAssignmentEntity> => {
                const entity = {
                    accountId,
                    roleId,
                    value,
                };

                await assignments.insert(assignments.create(entity));

                return entity;
            };

            const pairs = (entities: ContractAssignmentEntity[]) => entities
                .map((entity) => `${entity.accountId}:${entity.roleId}`)
                .sort();

            beforeEach(() => {
                assignments = context!.assignments;
            });

            it('should upsert by every property, and by a unique key', async () => {
                const other = await store('a', 'y');

                await store('a', 'x', 'old');

                // the order of the properties does not matter
                const entity = {
                    accountId: 'a',
                    roleId: 'x',
                    value: 'new',
                };

                expect(await assignments.upsert(assignments.create(entity), { by: ['roleId', 'accountId'] })).toEqual(entity);
                expect(await assignments.upsert(assignments.create({ ...entity, roleId: 'z' }), { by: ['value'] })).toEqual(entity);
                expect(await assignments.upsertMany([
                    assignments.create({ accountId: 'a', roleId: 'x' }),
                    assignments.create({ accountId: 'b', roleId: 'x' }),
                ])).toEqual([
                    {
                        accountId: 'a',
                        roleId: 'x',
                        value: null,
                    },
                    {
                        accountId: 'b',
                        roleId: 'x',
                        value: null,
                    },
                ]);
                expect(pairs(await assignments.findManyBy({}))).toEqual(['a:x', 'a:y', 'b:x']);
                expect(await assignments.findOneBy({ accountId: 'a', roleId: 'y' })).toEqual(other);
            });

            it('should remove by a part of the key', async () => {
                await store('a', 'x');
                await store('a', 'y');
                await store('b', 'x');

                expect(await assignments.removeManyBy({ accountId: 'a' })).toBe(2);
                expect(pairs(await assignments.findManyBy({}))).toEqual(['b:x']);
            });

            it('should insert, then update by every property on save', async () => {
                const sameAccount = await store('a', 'y');
                const sameRole = await store('b', 'x');

                await assignments.save(assignments.create({
                    accountId: 'a',
                    roleId: 'x',
                    value: 'old',
                }));

                const saved = await assignments.save(assignments.create({
                    accountId: 'a',
                    roleId: 'x',
                    value: 'new',
                }));

                expect(saved).toEqual({
                    accountId: 'a',
                    roleId: 'x',
                    value: 'new',
                });
                expect(await assignments.findOneBy({ accountId: 'a', roleId: 'x' })).toEqual(saved);
                expect(await assignments.findOneBy({ accountId: 'a', roleId: 'y' })).toEqual(sameAccount);
                expect(await assignments.findOneBy({ accountId: 'b', roleId: 'x' })).toEqual(sameRole);
                expect(await assignments.findManyBy({})).toHaveLength(3);
            });

            it('should keep the properties an update does not carry', async () => {
                const data = await store('a', 'x', 'old');

                const saved = await assignments.save(assignments.create({ accountId: 'a', roleId: 'x' }));

                expect(saved).toEqual({ accountId: 'a', roleId: 'x' });
                expect(await assignments.findManyBy({})).toEqual([data]);
            });

            it('should throw on an insert of a stored pair and leave the row unchanged', async () => {
                const data = await store('a', 'x', 'old');

                await expect(assignments.insert(assignments.create({
                    accountId: 'a',
                    roleId: 'x',
                    value: 'new',
                })))
                    .rejects.toBeInstanceOf(EntityConflictError);
                expect(await assignments.findManyBy({})).toEqual([data]);
            });

            it('should leave its own row out of a check of the unique keys', async () => {
                const data = await store('a', 'x', '1');

                // shares a property of the key with the first one
                await store('a', 'y', '2');

                const existing = await assignments.findOneBy({ accountId: 'a', roleId: 'x' });

                await expect(assignments.checkUniqueness({ value: '1' }, existing!)).resolves.toBeUndefined();
                await expect(assignments.checkUniqueness({ value: '2' }, existing!))
                    .rejects.toBeInstanceOf(EntityConflictError);

                await assignments.save(assignments.create(data));
                await expect(assignments.save(assignments.create({ ...data, value: '2' })))
                    .rejects.toBeInstanceOf(EntityConflictError);

                expect(await assignments.findOneBy({ accountId: 'a', roleId: 'x' })).toEqual(data);
            });

            it('should refuse a new row that misses a property of the key', async () => {
                for (const method of ['save', 'insert'] as const) {
                    const error = await assignments[method](assignments.create({ accountId: 'a' })).catch((e) => e);

                    expect(error).toBeInstanceOf(Error);
                    expect(error).not.toBeInstanceOf(EntityConflictError);
                }

                expect(await assignments.findManyBy({})).toEqual([]);
            });

            it('should remove by every property and keep them on the entity passed', async () => {
                const data = await store('a', 'x');

                await store('a', 'y');
                await store('b', 'x');

                const entity = await assignments.findOneBy({ accountId: 'a', roleId: 'x' });

                await assignments.remove(entity!);

                expect(entity).toEqual(data);
                expect(pairs(await assignments.findManyBy({}))).toEqual(['a:y', 'b:x']);
            });

            it('should ignore the removal of an entity that misses a property or is not stored', async () => {
                const data = await store('a', 'x');

                await assignments.remove(assignments.create({ accountId: 'a' }));
                await assignments.remove(assignments.create({ accountId: 'a', roleId: 'y' }));

                expect(await assignments.findManyBy({})).toEqual([data]);
            });

            it('should save and remove many entities by it', async () => {
                const data = {
                    accountId: 'a', 
                    roleId: 'x', 
                    value: null, 
                };
                const other = {
                    accountId: 'a', 
                    roleId: 'y', 
                    value: null, 
                };

                await assignments.saveMany([assignments.create(data), assignments.create(other)]);
                await assignments.saveMany([assignments.create({ ...data, value: 'new' })]);

                expect(await assignments.findOneBy({ accountId: 'a', roleId: 'x' })).toEqual({ ...data, value: 'new' });

                const third = {
                    accountId: 'b', 
                    roleId: 'x', 
                    value: null, 
                };

                await assignments.saveMany([assignments.create(third)]);
                await assignments.removeMany([data, third]);

                expect(await assignments.findManyBy({})).toEqual([other]);
            });

            it('should find by a part of the key, whatever its shape', async () => {
                await store('a', 'x');
                await store('a', 'y');
                await store('b', 'x');

                expect(pairs(await assignments.findManyBy({ accountId: 'a' }))).toEqual(['a:x', 'a:y']);
                expect(pairs(await assignments.findManyBy({ roleId: ['x'] }))).toEqual(['a:x', 'b:x']);
            });

            it('should count every row in findMany', async () => {
                await store('a', 'x');
                await store('a', 'y');
                await store('b', 'x');

                const all = await assignments.findMany(new Query());
                const page = await assignments.findMany(new Query({ pagination: new Pagination(2, 0) }));

                expect(pairs(all.data)).toEqual(['a:x', 'a:y', 'b:x']);
                expect(all.meta.total).toBe(3);
                expect(page.data).toHaveLength(2);
                expect(page.meta.total).toBe(3);
            });

            it('should refuse an update by id', async () => {
                await store('a', 'x');

                await expect(assignments.updateById('a', { value: 'new' })).rejects.toThrow(TypeError);
                await expect(assignments.updateById('a', { value: 'new' }))
                    .rejects.toThrow('An update by id requires a single primary property, the assignment has 2.');
                expect((await assignments.findManyBy({}))[0]?.value).toBeNull();
            });

            it('should refuse a removal by id', async () => {
                await store('a', 'x');

                await expect(assignments.removeById('a')).rejects.toThrow(TypeError);
                await expect(assignments.removeById('a'))
                    .rejects.toThrow('A removal by id requires a single primary property, the assignment has 2.');
                expect(await assignments.findManyBy({})).toHaveLength(1);
            });

            it('should refuse a lookup by id', async () => {
                await store('a', 'x');

                await expect(assignments.findOneById('a')).rejects.toThrow(TypeError);
                await expect(assignments.findOneById('a'))
                    .rejects.toThrow('A lookup by id requires a single primary property, the assignment has 2.');
            });

            it('should look up an id or name by the name only', async () => {
                await store('a', 'x');

                expect(await assignments.findOneByIdOrName('a')).toBeNull();
            });
        });
    });
}
