/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import { randomUUID } from 'node:crypto';
import { defineQuery } from '@rapiq/core';
import { isEntityConflictError, isEntityValidationError } from 'repoly';
import type { DataSource } from 'typeorm';
import {
    afterEach,
    beforeEach,
    describe,
    expect,
    it,
} from 'vitest';
import { defineAttributeKeyResolvers } from '../../../src';
import { readAttributeValues } from '../../attribute';
import { AccountEntity } from '../../data/account';
import { AccountAttributeEntity } from '../../data/account-attribute';
import {
    ACCOUNT_CUSTOM_KEYS_MAX,
    ACCOUNT_OPEN_STORE,
    AccountRepository,
    accountSchema,
} from '../../data/account-repository';
import { GroupEntity } from '../../data/group';
import { GroupAttributeEntity } from '../../data/group-attribute';
import type { Group } from '../../data/group-repository';
import { GroupRepository } from '../../data/group-repository';
import { NoteEntity } from '../../data/note';
import { NoteRepository } from '../../data/note-repository';
import { createTestDataSource } from '../../data-source';

describe('repository/module: attribute store', () => {
    let dataSource: DataSource;
    let accounts: AccountRepository;

    const store = (data: Partial<AccountEntity> = {}) => accounts.insert(accounts.create({
        name: 'foo',
        tenantId: 'a',
        ...data,
    }));

    const values = (id: string, kind?: 'internal' | 'custom') => readAttributeValues(dataSource, id, kind);

    beforeEach(async () => {
        dataSource = await createTestDataSource([
            AccountEntity,
            AccountAttributeEntity,
            GroupEntity,
            GroupAttributeEntity,
            NoteEntity,
        ]);
        accounts = new AccountRepository(dataSource.getRepository(AccountEntity));
    });

    afterEach(async () => {
        await dataSource.destroy();
    });

    it.each([
        ['save', (entity: AccountEntity) => accounts.save(entity)],
        ['saveWithAttributeStore', (entity: AccountEntity) => accounts.saveReplacing(entity)],
    ])('should hand back an entity that %s stores again without a change', async (_label, save) => {
        const { id } = await store({ contact: { email: 'foo@example.com' }, locale: 'de' });

        const saved = await save(accounts.create({ id, locale: 'fr' }));

        expect(saved).toEqual({
            id, 
            locale: 'fr', 
            updatedAt: expect.any(Date), 
        });
        expect(saved).not.toHaveProperty('tenantId');
        expect(saved).not.toHaveProperty('contact');

        await save(saved);

        expect(await accounts.findOneById(id)).toMatchObject({
            name: 'foo',
            tenantId: 'a',
            contact: { email: 'foo@example.com' },
            locale: 'fr',
        });
    });

    describe('reads', () => {
        let id: string;

        beforeEach(async () => {
            ({ id } = await store({ locale: 'de', attributes: { department: 'sales', level: 3 } }));
        });

        it.each([
            ['findOneById', () => accounts.findOneById(id)],
            ['findOneByName', () => accounts.findOneByName('foo')],
            ['findOneByIdOrName with an id', () => accounts.findOneByIdOrName(id)],
            ['findOneByIdOrName with a name', () => accounts.findOneByIdOrName('foo')],
        ])('should load every property and custom attribute with %s', async (_label, read) => {
            const entity = await read();

            expect(entity?.locale).toBe('de');
            expect(entity).not.toHaveProperty('theme');
            expect(entity?.attributes).toEqual({ department: 'sales', level: 3 });
        });

        it.each([
            ['findOneBy', async () => accounts.findOneBy({ id })],
            ['findManyBy', async () => (await accounts.findManyBy({ id }))[0]],
        ])('should load nothing of the store with %s', async (_label, read) => {
            const entity = await read();

            expect(entity?.id).toBe(id);
            expect(entity).not.toHaveProperty('locale');
            expect(entity).not.toHaveProperty('attributes');
        });

        it('should store what a write loaded through findOneBy and nothing else', async () => {
            const entity = await accounts.findOneBy({ id });

            await accounts.save(accounts.merge(entity!, { name: 'bar' }));

            expect(await values(id)).toEqual({
                locale: 'de',
                department: 'sales',
                level: '3',
            });
        });

        it('should load the keys a query names', async () => {
            const { data } = await accounts.findMany(defineQuery({ fields: ['name', 'locale', 'theme', 'attributes.department', 'attributes.missing'] }));

            expect(data).toEqual([{
                id,
                name: 'foo',
                locale: 'de',
                theme: null,
                attributes: { department: 'sales' },
            }]);
        });

        it('should load the whole map of custom attributes for a query that names it', async () => {
            const { data } = await accounts.findMany(defineQuery({ fields: ['name', 'attributes'] }));

            expect(data).toEqual([{
                id,
                name: 'foo',
                attributes: { department: 'sales', level: 3 },
            }]);
        });

        it('should load the properties, but no custom attribute, for a query without a projection', async () => {
            const { data } = await accounts.findMany(defineQuery());

            expect(data).toHaveLength(1);
            expect(data[0]).toMatchObject({
                id, 
                locale: 'de', 
                theme: null, 
            });
            expect(data[0]).not.toHaveProperty('attributes');
        });

        it('should serve the keys through a relation that reaches the entity', async () => {
            const other = await store({ name: 'bar', locale: 'fr' });
            const notes = new NoteRepository(dataSource.getRepository(NoteEntity));

            await notes.insert(notes.create({ text: 'first', accountId: id }));
            await notes.insert(notes.create({ text: 'second', accountId: other.id }));

            const { data } = await notes.findMany(defineQuery({
                relations: ['account'],
                fields: ['text', 'account.locale', 'account.attributes.department'],
                filters: { 'account.attributes.department': 'sales' },
            }));

            expect(data).toMatchObject([{
                text: 'first',
                account: { locale: 'de', attributes: { department: 'sales' } },
            }]);
            expect(data).toHaveLength(1);
        });

        it('should load the keys a single read with a query names', async () => {
            const entity = await accounts.findOneByQuery(id, defineQuery({ fields: ['locale', 'attributes.level'] }));

            expect(entity).toEqual({
                id,
                locale: 'de',
                attributes: { level: 3 },
            });
        });
    });

    describe('filters', () => {
        const find = async (filters: Record<string, unknown>) => {
            const { data, meta } = await accounts.findMany(defineQuery({ filters }));

            expect(meta.total).toBe(data.length);

            return data.map((entity) => entity.name).sort();
        };

        it('should filter by a property', async () => {
            await store({ name: 'a', locale: 'de' });
            await store({ name: 'b', locale: 'fr' });
            await store({ name: 'c' });

            expect(await find({ locale: 'de' })).toEqual(['a']);
        });

        it('should filter by custom attributes, one condition per key', async () => {
            await store({ name: 'a', attributes: { department: 'sales', location: 'berlin' } });
            await store({ name: 'b', attributes: { department: 'sales', location: 'paris' } });
            await store({
                name: 'c',
                attributes: {
                    department: 'it', 
                    location: 'berlin', 
                    'app.theme': 'dark', 
                }, 
            });

            expect(await find({ 'attributes.department': 'sales' })).toEqual(['a', 'b']);
            expect(await find({ 'attributes.department': 'sales', 'attributes.location': 'berlin' })).toEqual(['a']);
            expect(await find({ 'attributes.app.theme': 'dark' })).toEqual(['c']);
        });

        it('should keep a property and a custom attribute of the same name apart', async () => {
            await store({ name: 'a', locale: 'de' });
            await store({ name: 'b', attributes: { locale: 'de' } });

            expect(await find({ locale: 'de' })).toEqual(['a']);
            expect(await find({ 'attributes.locale': 'de' })).toEqual(['b']);
        });

        it('should match a text case-insensitively, also beyond 255 characters', async () => {
            const long = `${'x'.repeat(1000)}-${randomUUID()}`;

            await store({ name: 'a', attributes: { city: 'Düsseldorf', note: long } });
            await store({ name: 'b', attributes: { city: 'Köln' } });

            expect(await find({ 'attributes.city': 'DÜSSELDORF' })).toEqual(['a']);
            expect(await find({ 'attributes.city': ['köln', 'düsseldorf'] })).toEqual(['a', 'b']);
            expect(await find({ 'attributes.note': long.toUpperCase() })).toEqual(['a']);
        });

        it('should match a number or a boolean with the rows of its type and the text rows of its form', async () => {
            await store({ name: 'a', attributes: { code: 7 } });
            await store({ name: 'b', attributes: { code: '7' } });
            await store({ name: 'c', attributes: { code: '007' } });
            await store({ name: 'd', attributes: { code: true } });
            await store({ name: 'e', attributes: { code: 'true' } });
            await store({ name: 'f', attributes: { code: [7] } });

            expect(await find({ 'attributes.code': 7 })).toEqual(['a', 'b']);
            expect(await find({ 'attributes.code': '7' })).toEqual(['b']);
            expect(await find({ 'attributes.code': '007' })).toEqual(['c']);
            expect(await find({ 'attributes.code': true })).toEqual(['d', 'e']);
            expect(await find({ 'attributes.code': '[7]' })).toEqual([]);
        });

        it('should never find an unhashed property', async () => {
            await store({ name: 'a', secret: 's3cret' });

            expect(await find({ secret: 's3cret' })).toEqual([]);
        });
    });

    describe('writes', () => {
        it('should carry the keys of the store with create and merge', () => {
            const entity = accounts.create({
                name: 'foo',
                locale: 'de',
                attributes: { a: 1 },
            });

            expect(entity).toMatchObject({
                name: 'foo', 
                locale: 'de', 
                attributes: { a: 1 }, 
            });

            accounts.merge(entity, { locale: null, attributes: { b: 2 } });

            expect(entity).toMatchObject({ locale: null, attributes: { b: 2 } });
        });

        it.each(['save', 'insert'] as const)('should write the row and its attribute rows with %s', async (method) => {
            const entity = await accounts[method](accounts.create({
                name: 'foo',
                tenantId: 'a',
                locale: 'de',
                attributes: { a: 1 },
            }));

            expect(entity).toMatchObject({
                name: 'foo', 
                locale: 'de', 
                attributes: { a: 1 }, 
            });
            expect(await values(entity.id, 'internal')).toEqual({ locale: 'de' });
            expect(await values(entity.id, 'custom')).toEqual({ a: '1' });
        });

        it('should leave the entity an insert is handed as it was, its embedded object and its attributes included', async () => {
            const entity = accounts.create({
                name: 'foo',
                contact: { email: 'foo@example.com' },
                locale: 'de',
                attributes: { level: 3 },
            });
            const before = structuredClone({ ...entity });

            Object.freeze(entity.contact);
            Object.freeze(entity.attributes);
            Object.freeze(entity);

            const inserted = await accounts.insert(entity);

            expect(inserted).not.toBe(entity);
            expect(inserted).toBeInstanceOf(AccountEntity);
            expect(inserted).toMatchObject({
                id: expect.any(String),
                tenantId: null,
                locale: 'de',
                attributes: { level: 3 },
            });
            expect({ ...entity }).toEqual(before);
            expect(Object.keys(entity)).toEqual(Object.keys(before));
            expect(Object.keys(entity.contact)).toEqual(['email']);
            expect(await values(inserted.id)).toEqual({ locale: 'de', level: '3' });
        });

        it('should set the nullable columns of an inserted row', async () => {
            const entity = await accounts.insert(accounts.create({ name: 'foo', locale: 'de' }));

            expect(entity.tenantId).toBeNull();
        });

        it('should update the attribute rows with save', async () => {
            const { id } = await store({ locale: 'de', attributes: { a: 1 } });
            const entity = await accounts.findOneBy({ id });

            const saved = await accounts.save(accounts.merge(entity!, { locale: null, attributes: { a: null, b: 2 } }));

            expect(saved).not.toHaveProperty('locale');
            expect(saved.attributes).toEqual({ b: 2 });
            expect(await values(id)).toEqual({ b: '2' });
        });

        it.each(['save', 'insert'] as const)('should answer a duplicate with a conflict of the entity (%s)', async (method) => {
            await store();

            const error = await accounts[method](accounts.create({ name: 'foo', locale: 'de' })).catch((e: unknown) => e);

            expect(isEntityConflictError(error)).toBe(true);
            expect((error as Error).message).toBe('The account already exists.');
        });

        it('should answer the insert of a stored id with a conflict, also with custom attributes at the bound', async () => {
            const attributes = Object.fromEntries(Array.from({ length: ACCOUNT_CUSTOM_KEYS_MAX }, (_, i) => [`k${i}`, i]));
            const { id } = await store({ attributes });

            await expect(accounts.insert(accounts.create({
                id,
                name: 'bar',
                attributes: { extra: 1 },
            }))).rejects.toSatisfy(isEntityConflictError);

            expect(await values(id, 'custom')).not.toHaveProperty('extra');
        });

        it('should insert an entity with an id of its own and its attribute rows', async () => {
            const id = randomUUID();

            const entity = await accounts.insert(accounts.create({
                id,
                name: 'own',
                tenantId: 'a',
                locale: 'de',
                attributes: { a: 1 },
            }));

            expect(entity).toMatchObject({
                id, 
                locale: 'de', 
                attributes: { a: 1 }, 
            });
            expect(await values(id)).toEqual({ locale: 'de', a: '1' });
        });

        it.each(['save', 'insert'] as const)('should store no new row with more custom attributes than the store allows (%s)', async (method) => {
            const attributes = Object.fromEntries(Array.from({ length: ACCOUNT_CUSTOM_KEYS_MAX + 1 }, (_, i) => [`k${i}`, i]));

            await expect(accounts[method](accounts.create({
                id: randomUUID(), 
                name: 'own', 
                attributes, 
            })))
                .rejects.toSatisfy(isEntityValidationError);
            await expect(accounts[method](accounts.create({ name: 'new', attributes })))
                .rejects.toSatisfy(isEntityValidationError);

            expect(await accounts.findManyBy({})).toEqual([]);
        });

        it('should not overwrite the attribute rows of a stored row with insert', async () => {
            const { id } = await store({ locale: 'de' });

            await expect(accounts.insert(accounts.create({
                id, 
                name: 'bar', 
                locale: 'fr', 
            })))
                .rejects.toSatisfy(isEntityConflictError);

            expect((await accounts.findOneById(id))?.name).toBe('foo');
        });

        it('should replace the properties through a save of the subclass', async () => {
            const { id } = await store({
                locale: 'de', 
                theme: 'dark', 
                attributes: { a: 1 }, 
            });
            const entity = await accounts.findOneBy({ id });

            const saved = await accounts.saveReplacing(accounts.merge(entity!, { locale: 'fr' }));

            expect(saved.locale).toBe('fr');
            expect(await values(id)).toEqual({ locale: 'fr', a: '1' });
        });

        it('should remove the attribute rows with their parent', async () => {
            const entity = await store({ locale: 'de', attributes: { a: 1 } });

            await accounts.remove(entity);

            expect(await dataSource.getRepository(AccountAttributeEntity).count()).toBe(0);
        });
    });

    describe('properties: all', () => {
        it('should serve the keys its resolvers name to a query, and every one to a read by id', async () => {
            const open = new AccountRepository(dataSource.getRepository(AccountEntity), {
                attributes: ACCOUNT_OPEN_STORE,
                query: {
                    schema: accountSchema,
                    keyResolvers: defineAttributeKeyResolvers({ account: { store: ACCOUNT_OPEN_STORE, keys: ['foo'] } }),
                },
            });
            const { id } = await open.insert(open.create({ name: 'foo', ...{ foo: 1, bar: [2] } }));

            expect(await open.findOneById(id)).toMatchObject({ foo: 1, bar: [2] });

            const { data } = await open.findMany(defineQuery({ fields: ['name', 'foo'], filters: { foo: 1 } }));

            expect(data).toEqual([{
                id, 
                name: 'foo', 
                foo: 1, 
            }]);
        });
    });

    describe('parent without an update date or a scope', () => {
        it('should write and read its custom attributes', async () => {
            const groups = new GroupRepository(dataSource.getRepository<Group>(GroupEntity));
            const { id } = await groups.insert(groups.create({ name: 'staff', attributes: { a: 1 } }));

            await groups.save(groups.merge((await groups.findOneBy({ id }))!, { attributes: { a: null, b: [2] } }));

            expect(await groups.findOneById(id)).toEqual({
                id,
                name: 'staff',
                attributes: { b: [2] },
            });
        });
    });

    describe('without a store', () => {
        it('should read and write the columns only', async () => {
            const plain = new AccountRepository(dataSource.getRepository(AccountEntity), { attributes: undefined, query: undefined });
            const entity = await plain.insert(plain.create({ name: 'foo', locale: 'de' }));

            expect(entity).not.toHaveProperty('locale');
            expect(await plain.findOneById(entity.id)).not.toHaveProperty('attributes');
            expect(await dataSource.getRepository(AccountAttributeEntity).count()).toBe(0);
        });
    });
});
