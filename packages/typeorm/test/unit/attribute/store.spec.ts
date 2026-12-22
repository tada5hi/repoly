/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import { randomUUID } from 'node:crypto';
import type { DataSource, Repository } from 'typeorm';
import {
    afterEach,
    beforeEach,
    describe,
    expect,
    it,
} from 'vitest';
import type { AttributeStore, AttributeStoreSaveOptions } from '../../../src';
import {
    AttributeEntity,
    buildAttributeKeySources,
    carryAttributeStoreKeys,
    hydrateAttributeStore,
    pickAttributeStoreKeys,
    saveWithAttributeStore,
    writeAttributeStore,
} from '../../../src';
import { readAttributeValues } from '../../attribute';
import { AccountEntity } from '../../data/account';
import { AccountAttributeEntity } from '../../data/account-attribute';
import { ACCOUNT_ATTRIBUTE_STORE, ACCOUNT_OPEN_STORE } from '../../data/account-repository';
import { GroupEntity } from '../../data/group';
import { createTestDataSource } from '../../data-source';

type Account = AccountEntity & Record<string, any>;

const STORE = ACCOUNT_ATTRIBUTE_STORE;
const OPEN = ACCOUNT_OPEN_STORE;

describe('attribute/store', () => {
    let dataSource: DataSource;
    let accounts: Repository<Account>;

    const save = (
        entity: Account,
        store: AttributeStore = STORE,
        options?: AttributeStoreSaveOptions<Account>,
    ) => saveWithAttributeStore(accounts, store, entity, options);

    const create = (data: Record<string, unknown> = {}, store: AttributeStore = STORE) => save(
        Object.assign(accounts.create({ name: `account-${randomUUID().slice(0, 8)}`, tenantId: 'a' }), data),
        store,
    );

    /** The row as a write loads it: its columns only. */
    const load = (id: string) => accounts.findOneByOrFail({ id });

    const hydrate = async (id: string, store: AttributeStore = STORE, attributes = true) => {
        const entity = await load(id);

        await hydrateAttributeStore(dataSource.manager, store, [entity], { attributes });

        return entity;
    };

    const values = (id: string, kind?: 'internal' | 'custom') => readAttributeValues(dataSource, id, kind);

    beforeEach(async () => {
        dataSource = await createTestDataSource([AccountEntity, AccountAttributeEntity, GroupEntity]);
        accounts = dataSource.getRepository<Account>(AccountEntity);
    });

    afterEach(async () => {
        await dataSource.destroy();
    });

    describe('entity', () => {
        it('should hand an entity that extends it its columns and the filter index', () => {
            const metadata = dataSource.getMetadata(AccountAttributeEntity);

            expect(metadata.columns.map((column) => column.propertyName).sort()).toEqual([
                'accountId',
                'createdAt',
                'email',
                'id',
                'kind',
                'name',
                'note',
                'origin',
                'tenantId',
                'updatedAt',
                'value',
                'valueHash',
                'valueType',
            ]);
            expect(metadata.findColumnWithPropertyName('valueHash')?.isSelect).toBe(false);
            expect(metadata.indices.map((index) => index.columns.map((column) => column.propertyName)))
                .toContainEqual(['kind', 'name', 'valueHash']);
            expect(Object.getPrototypeOf(AccountAttributeEntity)).toBe(AttributeEntity);
        });
    });

    describe('keys', () => {
        it('should pick the listed properties and the custom attributes of a write', () => {
            const keys = pickAttributeStoreKeys(dataSource.manager, STORE, {
                id: randomUUID(),
                name: 'foo',
                locale: 'de',
                theme: undefined,
                other: 1,
                attributes: { a: 1 },
            });

            expect(keys.sort()).toEqual(['attributes', 'locale', 'theme']);
        });

        it('should pick every non-column key of a write with properties: all', () => {
            const keys = pickAttributeStoreKeys(dataSource.manager, OPEN, {
                id: randomUUID(),
                name: 'foo',
                tenantId: null,
                foo: 1,
                bar: undefined,
                attributes: { a: 1 },
            });

            expect(keys.sort()).toEqual(['bar', 'foo']);
        });

        it('should pick the custom attributes under the attributes property of the store', () => {
            const store: AttributeStore = { ...STORE, attributesProperty: 'custom' };
            const keys = pickAttributeStoreKeys(dataSource.manager, store, { attributes: { a: 1 }, custom: { a: 1 } });

            expect(keys).toEqual(['custom']);
        });

        it('should pick no embedded object of the parent with properties: all', () => {
            const keys = pickAttributeStoreKeys(dataSource.manager, OPEN, { contact: { email: 'a@b.c' }, foo: 1 });

            expect(keys).toEqual(['foo']);
        });

        it('should carry no key that would reach the prototype of the entity', () => {
            const data = JSON.parse('{ "__proto__": { "polluted": true }, "constructor": 1, "prototype": 2, "foo": 3 }');
            const entity = carryAttributeStoreKeys(dataSource.manager, OPEN, accounts.create({ name: 'foo' }), data);

            expect(entity.foo).toBe(3);
            expect(Object.getPrototypeOf(entity)).toBe(AccountEntity.prototype);
            expect(entity.constructor).toBe(AccountEntity);
            expect(entity).not.toHaveProperty('prototype');
            expect(entity.polluted).toBeUndefined();
        });

        it('should carry the keys of the store onto an entity, also an undefined or null one', () => {
            const data = {
                name: 'foo',
                locale: null,
                theme: undefined,
                other: 1,
                attributes: { a: 1 },
            };
            const entity = carryAttributeStoreKeys(dataSource.manager, STORE, accounts.create({ name: 'foo' }), data);

            expect(entity).toHaveProperty('locale', null);
            expect(entity).toHaveProperty('theme', undefined);
            expect(entity.attributes).toEqual({ a: 1 });
            expect(entity).not.toHaveProperty('other');
        });

        it('should refuse a store whose foreign key references no entity', () => {
            const store: AttributeStore = { ...STORE, foreignKey: 'tenantId' };

            expect(() => pickAttributeStoreKeys(dataSource.manager, store, {})).toThrow(/references no entity/);
        });

        it('should serve each property as a field and the custom rows as a map', () => {
            expect(buildAttributeKeySources(STORE)).toMatchObject([
                { keys: ['locale', 'theme', 'secret'], filterColumn: 'valueHash' },
                { prefix: 'attributes', filterColumn: 'valueHash' },
            ]);
            expect(buildAttributeKeySources({ ...STORE, attributesProperty: 'custom' })[1]).toMatchObject({ prefix: 'custom' });
            expect(buildAttributeKeySources({
                ...STORE, 
                properties: undefined, 
                attributes: false, 
            })).toEqual([]);
        });

        it('should serve the keys named with properties: all', () => {
            expect(buildAttributeKeySources(OPEN)).toEqual([]);
            expect(buildAttributeKeySources(OPEN, ['foo'])).toMatchObject([{ keys: ['foo'] }]);
        });
    });

    describe('write', () => {
        it('should store a property as an internal row and a custom attribute as a custom one', async () => {
            const { id } = await create({ locale: 'de', attributes: { department: 'sales' } });

            expect(await values(id, 'internal')).toEqual({ locale: 'de' });
            expect(await values(id, 'custom')).toEqual({ department: 'sales' });
        });

        it('should keep a property and a custom attribute of the same name apart', async () => {
            const { id } = await create({ locale: 'de', attributes: { locale: 'fr' } });

            const entity = await hydrate(id);

            expect(entity.locale).toBe('de');
            expect(entity.attributes).toEqual({ locale: 'fr' });
        });

        it('should delete the row of a key holding null, leave an undefined one and set any other', async () => {
            const { id } = await create({
                locale: 'de',
                theme: 'dark',
                secret: 'a',
                attributes: {
                    a: 1,
                    b: 2,
                    c: 3,
                },
            });

            await save(Object.assign(await load(id), {
                locale: null,
                theme: undefined,
                secret: 'b',
                attributes: {
                    a: null,
                    b: undefined,
                    c: 4,
                    d: 5,
                },
            }));

            expect(await values(id, 'internal')).toEqual({ theme: 'dark', secret: 'b' });
            expect(await values(id, 'custom')).toEqual({
                b: '2',
                c: '4',
                d: '5',
            });
        });

        it('should keep the keys a write does not carry', async () => {
            const { id } = await create({ locale: 'de', attributes: { a: 1 } });

            await save(Object.assign(await load(id), { theme: 'dark', attributes: { b: 2 } }));

            expect(await values(id)).toEqual({
                locale: 'de',
                theme: 'dark',
                a: '1',
                b: '2',
            });
        });

        it('should ignore the deletion of a key that is not stored', async () => {
            const { id } = await create();

            await save(Object.assign(await load(id), { locale: null, attributes: { a: null } }));

            expect(await values(id)).toEqual({});
        });

        it.each([
            ['a string', 'Foo'],
            ['an empty string', ''],
            ['a string that reads as a number', '007'],
            ['a number', 12.5],
            ['zero', 0],
            ['true', true],
            ['false', false],
            ['an array', ['a', 1, null]],
            ['an object', { a: { b: [1, 2] } }],
        ])('should read %s back as it was written', async (_label, value) => {
            const { id } = await create({ theme: value, attributes: { key: value } });

            const entity = await hydrate(id);

            expect(entity.theme).toEqual(value);
            expect(entity.attributes).toEqual({ key: value });
        });

        it('should store a JSON null as a value of its own', async () => {
            const store: AttributeStore = { ...STORE, properties: undefined };
            const { id } = await create();

            // through the store, null deletes: a row holding null is written apart
            await dataSource.getRepository(AccountAttributeEntity).save({
                accountId: id,
                name: 'empty',
                kind: 'custom',
                valueType: 'json',
                value: 'null',
            });

            expect((await hydrate(id, store)).attributes).toEqual({ empty: null });
        });

        it('should set the entity that was saved to what is stored', async () => {
            const created = await create({ locale: 'de', attributes: { a: 1 } });

            expect(created.locale).toBe('de');
            expect(created.attributes).toEqual({ a: 1 });

            const saved = await save(Object.assign(await load(created.id), { theme: null, attributes: { b: 2 } }));

            expect(saved.locale).toBe('de');
            expect(saved).not.toHaveProperty('theme');
            expect(saved.attributes).toEqual({ a: 1, b: 2 });

            // the custom attributes are loaded only when the write named them
            const plain = await save(Object.assign(await load(created.id), { name: 'renamed', attributes: undefined }));

            expect(plain.locale).toBe('de');
            expect(plain.attributes).toBeUndefined();
        });

        it('should write through the function of the options', async () => {
            const entity = Object.assign(accounts.create({ name: 'foo' }), { locale: 'de' });

            const saved = await save(entity, STORE, {
                write: async (repository, row) => {
                    await repository.insert(row);

                    return row;
                },
            });

            expect(await values(saved.id)).toEqual({ locale: 'de' });
            expect((await load(saved.id)).name).toBe('foo');
        });

        it('should write the keys of an input with writeAttributeStore', async () => {
            const { id } = await create({ locale: 'de' });

            await writeAttributeStore(dataSource.manager, STORE, { id, tenantId: 'a' }, {
                locale: null,
                theme: 'dark',
                name: 'ignored',
                attributes: { a: 1 },
            });

            expect(await values(id)).toEqual({ theme: 'dark', a: '1' });
            expect((await load(id)).name).not.toBe('ignored');
        });
    });

    describe('replace', () => {
        it('should replace the internal rows the input does not carry', async () => {
            const { id } = await create({ a: 0, b: 2 }, OPEN);

            expect(await values(id, 'internal')).toEqual({ a: '0', b: '2' });

            const saved = await save(Object.assign(await load(id), { a: 1 }), OPEN, { replace: true });

            expect(await values(id, 'internal')).toEqual({ a: '1' });
            expect(saved.a).toEqual(1);
            expect(saved).not.toHaveProperty('b');
        });

        it('should keep the internal rows the input does not carry by default', async () => {
            const { id } = await create({ a: 0, b: 2 }, OPEN);

            await save(Object.assign(await load(id), { a: 1 }), OPEN);

            expect(await values(id, 'internal')).toEqual({ a: '1', b: '2' });
        });

        it('should replace only the internal rows a predicate names', async () => {
            const { id } = await create({
                a: 0,
                b: 2,
                c: 3,
            }, OPEN);

            await save(Object.assign(await load(id), { d: 4 }), OPEN, { replace: (name) => name === 'b' || name === 'd' });

            expect(await values(id, 'internal')).toEqual({
                a: '0',
                c: '3',
                d: '4',
            });
        });

        it('should never delete a custom row', async () => {
            const { id } = await create({ locale: 'de', attributes: { a: 1 } });

            await save(Object.assign(await load(id), { theme: 'dark' }), STORE, { replace: true });

            expect(await values(id)).toEqual({ theme: 'dark', a: '1' });
        });
    });

    describe('properties: all', () => {
        it('should store no embedded object of the parent as a row', async () => {
            const { id } = await create({ contact: { email: 'a@b.c' }, foo: 1 }, OPEN);

            // a loaded entity carries the embedded object
            await save(Object.assign(await load(id), { foo: 2 }), OPEN, { replace: true });

            expect(await values(id)).toEqual({ foo: '2' });
            expect((await load(id)).contact).toEqual({ email: 'a@b.c' });
        });

        it('should hydrate every internal row, never over a column', async () => {
            const account = await create({}, OPEN);
            const attributes = dataSource.getRepository(AccountAttributeEntity);

            await attributes.save([
                {
                    name: 'foo',
                    value: 'bar',
                    valueType: 'string',
                    kind: 'internal',
                    accountId: account.id,
                },
                {
                    name: 'name',
                    value: 'shadowed',
                    valueType: 'string',
                    kind: 'internal',
                    accountId: account.id,
                },
            ]);

            const entity = await hydrate(account.id, OPEN);

            expect(entity.foo).toEqual('bar');
            expect(entity.name).toEqual(account.name);
        });

        it('should store no column of the parent as a row', async () => {
            const { id } = await create({ foo: 1 }, OPEN);

            expect(await values(id)).toEqual({ foo: '1' });
        });
    });

    describe('hydration', () => {
        it('should leave a property that is not set absent, also on an object a write cleared it on', async () => {
            const { id } = await create({ locale: 'de' });
            const entity = Object.assign(await load(id), { locale: 'de', theme: 'stale' });

            await hydrateAttributeStore(dataSource.manager, STORE, [entity]);

            expect(entity.locale).toBe('de');
            expect(entity).not.toHaveProperty('theme');
        });

        it('should load the custom attributes only when asked for', async () => {
            const { id } = await create({ locale: 'de', attributes: { a: 1 } });

            expect(await hydrate(id, STORE, false)).not.toHaveProperty('attributes');
            expect((await hydrate(id, STORE)).attributes).toEqual({ a: 1 });
        });

        it('should answer an empty map for a parent without custom attributes', async () => {
            const { id } = await create();

            expect((await hydrate(id)).attributes).toEqual({});
        });

        it('should load each of several parents its own rows and skip one without an id', async () => {
            const first = await create({ locale: 'de', attributes: { a: 1 } });
            const second = await create({ locale: 'fr' });
            const entities = [await load(first.id), await load(second.id), accounts.create({ name: 'new' })];

            await hydrateAttributeStore(dataSource.manager, STORE, entities, { attributes: true });

            expect(entities.map((entity) => [entity.locale, entity.attributes])).toEqual([
                ['de', { a: 1 }],
                ['fr', {}],
                [undefined, undefined],
            ]);
        });

        it('should load the custom attributes under the attributes property of the store', async () => {
            const store: AttributeStore = { ...STORE, attributesProperty: 'custom' };
            const { id } = await create({ custom: { a: 1 }, attributes: { ignored: 1 } }, store);

            const entity = await hydrate(id, store);

            expect(entity.custom).toEqual({ a: 1 });
            expect(entity).not.toHaveProperty('attributes');
        });
    });
});
