/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

/* eslint-disable max-classes-per-file */

import { randomUUID } from 'node:crypto';
import type { IQuery } from '@rapiq/core';
import {
    Field,
    Fields,
    Filters,
    Pagination,
    Query,
    Relation,
    Relations,
    Schema,
    SchemaRegistry,
    defineSchema,
    eq,
} from '@rapiq/core';
import type { EntityRepositoryLookupOptions } from 'repoly';
import { EntityConflictError, EntityRelationError, EntityValidationError } from 'repoly';
import type { DataSource, SelectQueryBuilder } from 'typeorm';
import { EntityPropertyNotFoundError } from 'typeorm';
import { EntityRelationLookupError, isDatabaseUniqueViolationError } from 'typeorm-extension';
import {
    afterEach,
    beforeEach,
    describe,
    expect,
    it,
} from 'vitest';
import type { TypeormEntityRepositoryOptions } from '../../src';
import { boundQueryPagination } from '../../src';
import { GroupEntity } from '../data/group';
import { MembershipEntity } from '../data/membership';
import { MembershipRepository } from '../data/membership-repository';
import { TokenEntity } from '../data/token';
import { UserEntity } from '../data/user';
import { UserRepository } from '../data/user-repository';
import { createTestDataSource, databaseType } from '../data-source';

const select = (...names: string[]): IQuery => new Query({ fields: new Fields(names.map((name) => new Field(name))) });

type TenantLookupOptions = EntityRepositoryLookupOptions & { tenantKey?: string };

/** Resolves the key of a tenant into the scope of a lookup. */
class TenantKeyRepository extends UserRepository {
    readonly resolved: (string | undefined)[] = [];

    protected override async resolveLookupOptions(options?: TenantLookupOptions): Promise<EntityRepositoryLookupOptions> {
        this.resolved.push(options?.tenantKey);

        return { scope: { tenantId: options?.tenantKey === 'key-a' ? 'a' : undefined } };
    }
}

/** Serves the users with at least two tokens, which takes a grouped query. */
class ManyTokensRepository extends UserRepository {
    protected override restrictQuery(qb: SelectQueryBuilder<UserEntity>): void {
        qb.leftJoin('user.tokens', 'token').having('COUNT(token.id) >= 2');
    }
}

/** Narrows by a HAVING without a join. */
class HavingRepository extends UserRepository {
    protected override restrictQuery(qb: SelectQueryBuilder<UserEntity>): void {
        qb.having('COUNT(user.id) >= 1');
    }
}

describe('repository/module', () => {
    let dataSource: DataSource;
    let users: UserRepository;

    const build = (options?: Partial<TypeormEntityRepositoryOptions>) => (
        new UserRepository(dataSource.getRepository(UserEntity), options)
    );

    const store = (data: Partial<UserEntity> = {}) => users.insert(users.create({
        name: 'foo',
        tenantId: 'a',
        ...data,
    }));

    beforeEach(async () => {
        dataSource = await createTestDataSource([GroupEntity, MembershipEntity, TokenEntity, UserEntity]);
        users = build();
    });

    afterEach(async () => {
        if (dataSource.isInitialized) {
            await dataSource.destroy();
        }
    });

    describe('extension', () => {
        it('should run on the reads that answer a caller', async () => {
            const { id } = await store();

            expect((await users.findOneById(id))?.extended).toBe('one');
            expect((await users.findOneByName('foo'))?.extended).toBe('one');
            expect((await users.findOneByIdOrName(id))?.extended).toBe('one');
            expect((await users.findOneByQuery(id))?.extended).toBe('one');
            expect((await users.findOneByQuery('foo'))?.extended).toBe('one');
            expect((await users.findMany(new Query())).data[0]?.extended).toBe('many');
        });

        it('should not run on the reads a write loads through', async () => {
            const { id } = await store();

            expect(await users.findOneBy({ id })).toMatchObject({ id, extended: undefined });
            expect((await users.findManyBy({ id }))[0]).toMatchObject({ id, extended: undefined });
        });
    });

    describe('id', () => {
        it('should answer an id no row can have without a query', async () => {
            await dataSource.destroy();

            // any query fails from here on
            await expect(users.findOneBy({ name: 'foo' })).rejects.toThrow();

            await expect(users.findOneBy({ id: 'foo' })).resolves.toBeNull();
            await expect(users.findOneById('foo')).resolves.toBeNull();
            await expect(users.findManyBy({ id: 'foo' })).resolves.toEqual([]);
        });

        it('should drop the ids no row can have from a list', async () => {
            const { id } = await store();

            expect((await users.findManyBy({ id: ['foo', id] })).map((entity) => entity.id)).toEqual([id]);
            expect((await users.findOneBy({ id: ['foo', id] }))?.id).toBe(id);

            await dataSource.destroy();

            await expect(users.findManyBy({ id: ['foo', 'bar'] })).resolves.toEqual([]);
            await expect(users.findOneBy({ id: ['foo', 'bar'] })).resolves.toBeNull();
        });

        it('should ignore the removal of an id no row can have without a query', async () => {
            const entity = users.create({ id: 'foo', name: 'foo' });

            await dataSource.destroy();

            await expect(users.remove(entity)).resolves.toBeUndefined();
            expect(entity.id).toBe('foo');
        });

        it('should tell an id from a name by isId', async () => {
            const numeric = build({ isId: (value) => /^\d+$/.test(value) });
            const { id } = await store();

            expect(await numeric.findOneById(id)).toBeNull();
            expect(await numeric.findOneByIdOrName(id)).toBeNull();
            expect((await numeric.findOneByIdOrName('foo'))?.id).toBe(id);
        });
    });

    describe('name & scope', () => {
        it('should look up the configured name column', async () => {
            const { id } = await store({ secret: 'bar' });

            expect((await build({ nameProperty: 'secret' }).findOneByName('bar'))?.id).toBe(id);
        });

        it('should refuse a configured name column the entity does not have', async () => {
            await expect(build({ nameProperty: 'title' }).findOneByName('foo')).rejects.toThrow(EntityPropertyNotFoundError);
        });

        it('should look up by id only when the entity has no column of the default name', async () => {
            const group = await dataSource.getRepository(GroupEntity).save({ name: 'staff' });
            const user = await store();
            const memberships = new MembershipRepository(dataSource.getRepository(MembershipEntity));
            const { id } = await memberships.insert(memberships.create({ userId: user.id, groupId: group.id }));

            expect(await memberships.findOneByName('foo')).toBeNull();
            expect(await memberships.findOneByIdOrName('foo')).toBeNull();
            expect(await memberships.findOneByIdOrName(randomUUID())).toBeNull();
            expect((await memberships.findOneByIdOrName(id))?.id).toBe(id);
        });

        it('should apply the scope of the repository to a lookup by name', async () => {
            const { id } = await store({ status: 'inactive' });

            expect(await users.findOneByName('foo')).toBeNull();
            expect(await users.findOneByIdOrName('foo')).toBeNull();
            // a read without a query builder
            expect((await users.findOneByIdOrName(id))?.id).toBe(id);
        });

        it('should resolve the lookup options once before every lookup by name', async () => {
            const { id } = await store({ tenantId: 'a' });

            await store({ tenantId: 'b' });

            const repository = new TenantKeyRepository(dataSource.getRepository(UserEntity));

            for (const lookup of [
                (options: TenantLookupOptions) => repository.findOneByName('foo', options),
                (options: TenantLookupOptions) => repository.findOneByIdOrName('foo', options),
                (options: TenantLookupOptions) => repository.findOneByQuery('foo', undefined, options),
            ]) {
                expect((await lookup({ tenantKey: 'key-a' }))?.id).toBe(id);
                expect(repository.resolved.splice(0)).toEqual(['key-a']);

                // an owner that is not found
                expect(await lookup({ tenantKey: 'missing' })).toBeNull();
                expect(repository.resolved.splice(0)).toEqual(['missing']);
            }
        });

        it('should look up by id only without a name column', async () => {
            const unnamed = build({ nameProperty: false });
            const { id } = await store();

            expect(await unnamed.findOneByName('foo')).toBeNull();
            expect(await unnamed.findOneByIdOrName('foo')).toBeNull();
            expect(await unnamed.findOneByQuery('foo')).toBeNull();
            expect((await unnamed.findOneByIdOrName(id))?.id).toBe(id);
            expect((await unnamed.findOneByQuery(id))?.id).toBe(id);
            expect(await unnamed.findOneByQuery(randomUUID())).toBeNull();
        });

        it('should refuse a scope property that is not configured', async () => {
            await store();

            await expect(users.findOneByName('foo', { scope: { tenant: 'a' } })).rejects.toThrow(TypeError);
            await expect(users.findOneByIdOrName('foo', { scope: { tenant: 'a' } })).rejects.toThrow(TypeError);
            await expect(users.findOneByQuery('foo', undefined, { scope: { tenant: 'a' } })).rejects.toThrow(TypeError);
            await expect(build({ scopeProperties: undefined }).findOneByName('foo', { scope: { tenantId: 'a' } }))
                .rejects.toThrow(TypeError);
        });

        it('should match nothing with an undefined scope value', async () => {
            await store({ tenantId: 'a' });
            await store({ tenantId: null });

            expect(await users.findOneByName('foo', { scope: { tenantId: undefined } })).toBeNull();
            expect(await users.findOneByQuery('foo', undefined, { scope: { tenantId: undefined } })).toBeNull();
            expect((await users.findOneByName('foo', { scope: { tenantId: null } }))?.tenantId).toBeNull();
        });
    });

    describe('findMany', () => {
        it('should apply the scope of the repository to the rows and the total', async () => {
            const { id } = await store();

            await store({ name: 'bar', status: 'inactive' });

            const { data, meta } = await users.findMany(new Query());

            expect(data.map((entity) => entity.id)).toEqual([id]);
            expect(meta.total).toBe(1);
        });

        it('should apply filters and count the rows before the pagination', async () => {
            await store({ name: 'a', tenantId: 'x' });
            await store({ name: 'b', tenantId: 'x' });
            await store({ name: 'c', tenantId: 'y' });

            const { data, meta } = await users.findMany(new Query({
                filters: new Filters('and', [eq('tenantId', 'x')]),
                pagination: new Pagination(1),
            }));

            expect(data).toHaveLength(1);
            expect(data[0]?.tenantId).toBe('x');
            expect(meta).toEqual({ total: 2, limit: 1 });
        });

        it('should return every child of an included to-many relation', async () => {
            const tokens = dataSource.getRepository(TokenEntity);

            for (const name of ['a', 'b', 'c']) {
                const { id } = await store({ name });

                await tokens.save([{ name: `${name}1`, userId: id }, { name: `${name}2`, userId: id }]);
            }

            const relations = new Relations([new Relation('tokens')]);
            const names = (entity: UserEntity) => entity.tokens?.map((token) => token.name).sort();

            const all = await users.findMany(new Query({ relations }));

            expect(all.meta.total).toBe(3);
            expect(all.data).toHaveLength(3);

            const page = await users.findMany(new Query({ relations, pagination: new Pagination(2) }));

            expect(page.meta.total).toBe(3);
            expect(page.data).toHaveLength(2);

            for (const entity of [...all.data, ...page.data]) {
                expect(names(entity)).toEqual([`${entity.name}1`, `${entity.name}2`]);
            }
        });

        it('should hand restrictQuery a builder grouped by the id', async () => {
            const { id } = await store({ name: 'a' });
            const other = await store({ name: 'b' });

            await dataSource.getRepository(TokenEntity).save([
                { name: 'a1', userId: id },
                { name: 'a2', userId: id },
                { name: 'b1', userId: other.id },
            ]);

            const { data } = await new ManyTokensRepository(dataSource.getRepository(UserEntity)).findMany(new Query());

            expect(data.map((entity) => entity.id)).toEqual([id]);
        });

        it('should group the rows only with a join or a HAVING', async () => {
            const statements: string[] = [];

            dataSource.logger = {
                logQuery: (statement: string) => {
                    statements.push(statement);
                },
            } as unknown as DataSource['logger'];

            const isGrouped = async (repository: UserRepository, query: IQuery) => {
                statements.length = 0;

                await repository.findMany(query);

                expect(statements.length).toBeGreaterThan(0);

                return statements.some((statement) => statement.includes('GROUP BY'));
            };

            const having = new HavingRepository(dataSource.getRepository(UserEntity));

            // postgres reads the whole table for a grouping, whatever index serves the sort
            expect(await isGrouped(users, new Query({ pagination: new Pagination(1) }))).toBe(false);
            expect(await isGrouped(users, new Query({ relations: new Relations([new Relation('tokens')]) }))).toBe(true);
            expect(await isGrouped(having, new Query())).toBe(true);
        });

        it('should hide what a field condition denies', async () => {
            await store({ name: 'a', tenantId: 'x' });
            await store({ name: 'b', tenantId: 'y' });

            const query = new Query({
                fields: new Fields([
                    new Field('name'),
                    new Field('status', undefined, eq('tenantId', 'x')),
                ]),
            });

            const { data } = await users.findMany(query);
            const visible = Object.fromEntries(data.map((entity) => [entity.name, entity.status]));

            expect(visible).toEqual({ a: 'active', b: undefined });
            expect(data[0]?.tenantId).toBeUndefined();

            const one = await users.findOneByQuery('b', query);

            expect(one?.status).toBeUndefined();
        });
    });

    describe('maxLimit of the schema', () => {
        const schema = defineSchema<UserEntity>({ name: 'user', pagination: { maxLimit: 2 } });

        beforeEach(async () => {
            for (const name of ['a', 'b', 'c']) {
                await store({ name });
            }
        });

        it('should page a query without a limit at the bound, built or not', async () => {
            const bounded = build({ query: { schema } });

            for (const query of [undefined, {}, new Query(), { pagination: { offset: 1 } }]) {
                const { data, meta } = await bounded.findMany(query);

                expect(data).toHaveLength(2);
                expect(meta).toMatchObject({ total: 3, limit: 2 });
            }

            expect((await bounded.findMany({ pagination: { offset: 1 } })).meta).toEqual({
                total: 3,
                limit: 2,
                offset: 1,
            });
        });

        it('should keep a limit up to the bound', async () => {
            const bounded = build({ query: { schema } });

            expect((await bounded.findMany({ pagination: { limit: 1 } })).meta).toEqual({ total: 3, limit: 1 });
            expect((await bounded.findMany(new Query({ pagination: new Pagination(2) }))).data).toHaveLength(2);
        });

        it('should refuse a limit above the bound before anything is read', async () => {
            const bounded = build({ query: { schema } });

            // a read would fail with another error
            await dataSource.destroy();

            await expect(bounded.findMany({ pagination: { limit: 3 } })).rejects.toBeInstanceOf(EntityValidationError);
            await expect(bounded.findMany(new Query({ pagination: new Pagination(1000) })))
                .rejects.toThrow('The limit 1000 exceeds the maximum of 2.');
        });

        it('should page a limit of null at the bound, as a query without one', async () => {
            const bounded = build({ query: { schema } });

            for (const query of [
                { pagination: { limit: null } },
                new Query({ pagination: new Pagination(null as never) }),
                new Query({ pagination: new Pagination(null as never, 1) }),
            ]) {
                const { data, meta } = await bounded.findMany(query as never);

                expect(data).toHaveLength(2);
                expect(meta).toMatchObject({ total: 3, limit: 2 });
            }
        });

        it.each([
            ['zero', 0],
            ['a negative number', -1],
            ['a fraction', 1.5],
            ['NaN', NaN],
            ['infinity', Infinity],
            ['text', '1'],
            ['a list', [1]],
            ['an object', { valueOf: () => 1 }],
            ['a boolean', true],
        ])('should refuse a limit that is %s before anything is read', async (_name, limit) => {
            const bounded = build({ query: { schema } });

            // a read would fail with another error
            await dataSource.destroy();

            await expect(bounded.findMany({ pagination: { limit: limit as never } }))
                .rejects.toBeInstanceOf(EntityValidationError);
            await expect(bounded.findMany(new Query({ pagination: new Pagination(limit as never) })))
                .rejects.toBeInstanceOf(EntityValidationError);
        });

        it('should refuse a schema named without a registry that holds it, in place of an unbounded read', async () => {
            const registry = new SchemaRegistry();

            registry.add(schema);

            expect(() => boundQueryPagination(new Query(), { schema: 'user' })).toThrow(TypeError);
            expect(() => boundQueryPagination(new Query(), { schema: 'foo', registry })).toThrow(TypeError);
            expect(boundQueryPagination(new Query(), { schema: 'user', registry }).pagination.limit).toBe(2);

            // a read would fail with another error
            await dataSource.destroy();

            await expect(build({ query: { schema: 'user' } }).findMany()).rejects.toBeInstanceOf(TypeError);
            await expect(build({ query: { schema: 'foo', registry } }).findMany({ pagination: { limit: 1 } }))
                .rejects.toBeInstanceOf(TypeError);
        });

        it('should keep the bound of a schema named through the registry', async () => {
            const registry = new SchemaRegistry();

            registry.add(schema);

            const { meta } = await build({ query: { schema: 'user', registry } }).findMany();

            expect(meta).toEqual({ total: 3, limit: 2 });
        });

        it('should not bound a query without a schema or without a maxLimit', async () => {
            const open = build({ query: { schema: defineSchema<UserEntity>({ name: 'user' }) } });

            expect((await users.findMany()).meta).toEqual({ total: 3 });
            expect((await open.findMany()).meta).toEqual({ total: 3 });
            expect((await open.findMany({ pagination: { limit: 1000 } })).meta).toEqual({ total: 3, limit: 1000 });
        });

        it('should not bound a single read with a query', async () => {
            const bounded = build({ query: { schema } });

            expect((await bounded.findOneByQuery('a', new Query({ pagination: new Pagination(1000) })))?.name).toBe('a');
        });
    });

    describe('requiredProperties', () => {
        it('should select nothing but the projection without them', async () => {
            await store();

            const { data } = await users.findMany(select('name'));

            expect(data[0]?.name).toBe('foo');
            expect(data[0]?.tenantId).toBeUndefined();
        });

        it('should keep them on a row whatever the projection names', async () => {
            const { id } = await store();
            const repository = build({ requiredProperties: ['id', 'tenantId'] });

            const { data } = await repository.findMany(select('name'));

            expect(data[0]).toEqual({
                id,
                name: 'foo',
                tenantId: 'a',
                extended: 'many',
            });
            expect(await repository.findOneByQuery('foo', select('name'))).toMatchObject({ id, tenantId: 'a' });
            expect(await repository.findOneByQuery(id, select('name'))).toMatchObject({ id, tenantId: 'a' });
        });

        it('should not narrow a read without a projection', async () => {
            await store();

            const { data } = await build({ requiredProperties: ['tenantId'] }).findMany(new Query());

            expect(data[0]).toMatchObject({
                name: 'foo',
                tenantId: 'a',
                status: 'active',
            });
        });

        it('should select a column that is hidden by default', async () => {
            await store({ secret: 'x' });

            const repository = build({ requiredProperties: ['secret'] });

            expect((await repository.findMany(new Query())).data[0]?.secret).toBe('x');
            expect((await repository.findMany(select('name'))).data[0]?.secret).toBe('x');
        });

        it('should keep a column the query reads for a condition or internally only', async () => {
            await store();

            const { data } = await build({ requiredProperties: ['tenantId', 'groupId'] }).findMany(new Query({
                fields: new Fields([
                    new Field('name', undefined, eq('tenantId', 'a')),
                    new Field('groupId', undefined, undefined, undefined, true),
                ]),
            }));

            expect(data[0]).toMatchObject({
                name: 'foo',
                tenantId: 'a',
                groupId: null,
            });
        });

        it('should keep the condition of a required field', async () => {
            await store();

            const { data } = await build({ requiredProperties: ['tenantId'] }).findMany(new Query({
                fields: new Fields([
                    new Field('name'),
                    new Field('tenantId', undefined, eq('name', 'bar')),
                ]),
            }));

            expect(data[0]?.name).toBe('foo');
            expect(data[0]?.tenantId).toBeUndefined();
        });

        it('should refuse a column the entity does not have', async () => {
            await expect(build({ requiredProperties: ['tenant'] }).findMany(new Query())).rejects.toThrow(TypeError);
        });
    });

    describe('query', () => {
        // rapiq folds nothing on mysql, where the default collation ignores the case
        it.skipIf(databaseType === 'mysql')('should compare the caseSensitive paths without folding them', async () => {
            const entity = await store();
            const statements: string[] = [];

            await dataSource.getRepository(TokenEntity).insert({ name: 'token', userId: entity.id });
            dataSource.logger = {
                logQuery: (statement: string) => {
                    statements.push(statement); 
                }, 
            } as unknown as DataSource['logger'];

            const read = async (options?: Partial<TypeormEntityRepositoryOptions>) => {
                statements.length = 0;

                const { data } = await build(options).findMany({ filters: { 'tokens.name': 'token', name: entity.name } });

                expect(data.map(({ id }) => id)).toEqual([entity.id]);

                return statements.join(' ').match(/lower\(/gi)?.length;
            };

            const folded = await read();
            const kept = await read({ query: { caseSensitive: ['tokens.name'] } });

            expect(kept).toBeGreaterThan(0);
            expect(kept).toBe(folded! / 2);
            expect(await read({ query: { caseSensitive: ['tokens.name', 'name'] } })).toBeUndefined();
            // every path, without a list to keep in step with the schema
            expect(await read({ query: { caseSensitive: true } })).toBeUndefined();
            expect(await read({ query: { caseSensitive: false } })).toBe(folded);
        });

        it('should run a query with the schema of the options', async () => {
            await store({ secret: 'x' });

            const schema = new Schema<UserEntity>({ name: 'user', fields: { required: ['secret'] } });

            // rapiq selects the column for the server and removes it again
            expect((await build({ query: { schema } }).findMany(new Query())).data[0]).not.toHaveProperty('secret');
            expect((await build({ query: { schema }, requiredProperties: ['secret'] }).findMany(new Query())).data[0]?.secret)
                .toBe('x');
        });
    });

    describe('findOneWithQuery', () => {
        it('should fall back to a name shaped like an id', async () => {
            const name = randomUUID();
            const { id } = await store({ name });

            expect((await users.findOneByQuery(name))?.id).toBe(id);
            expect((await users.findOneByQuery(name, undefined, { scope: { tenantId: 'a' } }))?.id).toBe(id);
            expect(await users.findOneByQuery(name, undefined, { scope: { tenantId: 'b' } })).toBeNull();
        });

        it('should not fall back when the query filters the row of the id away', async () => {
            const { id } = await store();

            await store({ name: id, tenantId: 'b' });

            const query = new Query({ filters: new Filters('and', [eq('tenantId', 'b')]) });

            expect(await users.findOneByQuery(id, query)).toBeNull();
        });

        it('should apply the scope of the repository by id and by name', async () => {
            const { id } = await store({ status: 'inactive' });

            expect(await users.findOneByQuery(id)).toBeNull();
            expect(await users.findOneByQuery('foo')).toBeNull();
        });
    });

    describe('write', () => {
        it('should set the generated columns of an inserted entity', async () => {
            const entity = await users.insert(users.create({ name: 'foo' }));

            expect(entity.id).toEqual(expect.any(String));
            expect(entity.status).toBe('active');
            expect(entity.createdAt).toBeInstanceOf(Date);
            expect(entity.tenantId).toBeNull();
            expect(await users.findOneBy({ id: entity.id })).toMatchObject({ name: 'foo', status: 'active' });
        });

        it('should keep the values of an inserted entity', async () => {
            const group = await dataSource.getRepository(GroupEntity).save({ name: 'staff' });
            const entity = await store({ status: 'idle', groupId: group.id });

            expect(entity).toMatchObject({
                tenantId: 'a',
                status: 'idle',
                groupId: group.id,
            });
        });

        it('should leave out what a partial save does not carry, a hidden column included', async () => {
            const { id } = await store({ secret: 'x' });

            const saved = await users.save(users.create({ id, name: 'bar' }));

            expect(saved).toEqual({ id, name: 'bar' });
            expect(saved).not.toHaveProperty('tenantId');
            expect(saved).not.toHaveProperty('secret');

            await users.save(saved);

            expect(await dataSource.getRepository(UserEntity).findOneOrFail({
                where: { id },
                select: {
                    name: true,
                    tenantId: true,
                    secret: true,
                },
            })).toMatchObject({
                name: 'bar',
                tenantId: 'a',
                secret: 'x',
            });
        });

        it('should answer a duplicate with a conflict that names the entity', async () => {
            const { id } = await store();

            const write = users.write(() => dataSource.getRepository(UserEntity).insert({ name: 'foo', tenantId: 'a' }));

            await expect(write).rejects.toBeInstanceOf(EntityConflictError);
            await expect(write).rejects.toThrow('The user already exists.');
            await expect(write).rejects.toSatisfy((e: Error) => isDatabaseUniqueViolationError(e.cause));
            await expect(users.insert(users.create({ id, name: 'bar' }))).rejects.toBeInstanceOf(EntityConflictError);
            await expect(users.checkUniqueness({ name: 'foo', tenantId: 'a' })).rejects.toThrow('The user already exists.');
        });

        it('should pass on any other error of a write', async () => {
            const error = new Error('foo');

            await expect(users.write(async () => {
                throw error;
            })).rejects.toBe(error);
        });

        it('should run beforeRemove while the row is stored', async () => {
            const removed: (UserEntity | null)[] = [];

            class RecordingRepository extends UserRepository {
                protected override async beforeRemove(entity: UserEntity): Promise<void> {
                    removed.push(await this.findOneBy({ id: entity.id }));
                }
            }

            const entity = await store();
            const { id } = entity;

            await new RecordingRepository(dataSource.getRepository(UserEntity)).remove(entity);

            expect(removed.map((user) => user?.id)).toEqual([id]);
            expect(await users.findOneBy({ id })).toBeNull();
        });

        it('should ignore the removal of an entity without an id', async () => {
            await store();

            await expect(users.remove(users.create({ name: 'foo' }))).resolves.toBeUndefined();
            expect(await users.findManyBy({})).toHaveLength(1);
        });
    });

    describe('merge of a reference value', () => {
        const storeGroup = (name: string) => dataSource.getRepository(GroupEntity).save({ name });

        const createWithGroup = async (group: GroupEntity) => {
            const data: Partial<UserEntity> = { name: 'foo', groupId: group.id };

            await users.validateRelations(data);

            return users.create(data);
        };

        it('should win over the entity attached before', async () => {
            const a = await storeGroup('a');
            const b = await storeGroup('b');
            const entity = users.merge(await createWithGroup(a), { groupId: b.id });

            expect(entity).not.toHaveProperty('group');

            const { id } = await users.save(entity);

            expect((await users.findOneBy({ id }))?.groupId).toBe(b.id);

            const validated: Partial<UserEntity> = { groupId: a.id };

            await users.validateRelations(validated);
            await users.save(users.merge(users.merge(entity, validated), { groupId: null }));

            expect((await users.findOneBy({ id }))?.groupId).toBeNull();
        });

        it('should keep the attached entity when it does not change or is not named', async () => {
            const group = await storeGroup('a');
            const entity = await createWithGroup(group);

            expect(users.merge(entity, { groupId: group.id }).group).toMatchObject({ id: group.id });
            expect(users.merge(entity, { name: 'bar', groupId: undefined }).group).toMatchObject({ id: group.id });
        });

        it('should leave a relation object of the data alone', async () => {
            const a = await storeGroup('a');
            const b = await storeGroup('b');
            const { id } = await users.save(users.merge(await createWithGroup(a), { groupId: b.id, group: b }));

            expect((await users.findOneBy({ id }))?.groupId).toBe(b.id);
        });
    });

    describe('validateRelations', () => {
        it('should attach the entity a reference names', async () => {
            const group = await dataSource.getRepository(GroupEntity).save({ name: 'staff' });
            const data: Partial<UserEntity> = { groupId: group.id };

            await users.validateRelations(data);

            expect(data.group).toEqual(expect.objectContaining({ id: group.id, name: 'staff' }));
        });

        it('should leave a relation alone that is null or not named', async () => {
            const data: Partial<UserEntity> = { groupId: null };

            await users.validateRelations(data);
            await expect(users.validateRelations({ name: 'foo' })).resolves.toBeUndefined();

            expect(data).toEqual({ groupId: null });
        });

        it('should refuse a reference to an entity that does not exist', async () => {
            const error = await users.validateRelations({ groupId: randomUUID() }).catch((e: unknown) => e);

            expect(error).toBeInstanceOf(EntityRelationError);
            expect(error).toBeInstanceOf(EntityValidationError);
            expect((error as EntityValidationError).message).toEqual('The group of the user does not exist.');
            expect((error as EntityValidationError).cause).toBeInstanceOf(EntityRelationLookupError);
        });
    });
});
