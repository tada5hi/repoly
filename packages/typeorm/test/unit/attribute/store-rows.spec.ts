/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import { randomUUID } from 'node:crypto';
import { isEntityValidationError } from 'repoly';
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
    hashAttributeValue,
    hydrateAttributeStore,
    isAttributeStoreChanged,
    saveWithAttributeStore,
    writeAttributeStore,
} from '../../../src';
import { readAttributeRows, readAttributeValues } from '../../attribute';
import { AccountEntity } from '../../data/account';
import { AccountAttributeEntity } from '../../data/account-attribute';
import { ACCOUNT_ATTRIBUTE_STORE, ACCOUNT_CUSTOM_KEYS_MAX, ACCOUNT_OPEN_STORE } from '../../data/account-repository';
import { GroupEntity } from '../../data/group';
import { createTestDataSource, databaseType } from '../../data-source';

type Account = AccountEntity & Record<string, any>;

const STORE = ACCOUNT_ATTRIBUTE_STORE;
const OPEN = ACCOUNT_OPEN_STORE;

describe('attribute/store: rows', () => {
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

    const hydrate = async (id: string, store: AttributeStore = STORE, custom = true) => {
        const entity = await load(id);

        await hydrateAttributeStore(dataSource.manager, store, [entity], { custom });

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

    describe('hash', () => {
        it('should store the hash of the text of a value', async () => {
            const { id } = await create({ locale: 'DE', attributes: { level: 3 } });
            const rows = await readAttributeRows(dataSource, id);

            expect(Object.fromEntries(rows.map((row) => [row.name, row.valueHash]))).toEqual({
                locale: hashAttributeValue('de'),
                level: hashAttributeValue('3'),
            });
        });

        it('should store no hash for an unhashed name', async () => {
            const { id } = await create({ secret: 's3cret', locale: 'de' });
            const rows = await readAttributeRows(dataSource, id);

            expect(Object.fromEntries(rows.map((row) => [row.name, row.valueHash]))).toEqual({
                secret: null,
                locale: hashAttributeValue('de'),
            });
            expect((await hydrate(id)).secret).toBe('s3cret');
        });

        it('should follow the value with the hash', async () => {
            const { id } = await create({ locale: 'de' });

            await save(Object.assign(await load(id), { locale: 'fr' }));

            const [row] = await readAttributeRows(dataSource, id);

            expect(row).toMatchObject({ value: 'fr', valueHash: hashAttributeValue('fr') });
        });

        it('should hash a row stored without a hash on its next write, also with the same value', async () => {
            const { id } = await create();

            await dataSource.getRepository(AccountAttributeEntity).save({
                accountId: id,
                name: 'locale',
                kind: 'internal',
                valueType: 'string',
                value: 'de',
            });

            expect(await isAttributeStoreChanged(dataSource.manager, STORE, { id }, { locale: 'de' })).toBe(true);

            await save(Object.assign(await load(id), { locale: 'de' }));

            const rows = await readAttributeRows(dataSource, id);

            expect(rows).toHaveLength(1);
            expect(rows[0]).toMatchObject({ valueHash: hashAttributeValue('de'), tenantId: 'a' });
        });
    });

    describe('scope properties', () => {
        it('should copy the scope properties of the parent onto each row', async () => {
            const { id } = await create({ locale: 'de', attributes: { a: 1 } });
            const other = await create({ tenantId: null, locale: 'de' });

            expect((await readAttributeRows(dataSource, id)).map((row) => row.tenantId)).toEqual(['a', 'a']);
            expect((await readAttributeRows(dataSource, other.id)).map((row) => row.tenantId)).toEqual([null]);
        });

        it('should set a changed scope of the parent on the rows a write names, and leave the others', async () => {
            const { id } = await create({
                locale: 'de',
                theme: 'dark',
                attributes: { a: 1 },
            });

            // the same value: the row is written again for its scope alone
            await save(Object.assign(await load(id), { tenantId: 'b', locale: 'de' }));

            expect((await readAttributeRows(dataSource, id)).map((row) => [row.name, row.tenantId])).toEqual([
                ['a', 'a'],
                ['locale', 'b'],
                ['theme', 'a'],
            ]);
        });

        it('should accept the properties and the scope properties of a store as readonly lists', async () => {
            const properties = ['locale'] as const;
            const scopeProperties = ['tenantId'] as const;
            const store: AttributeStore = {
                ...STORE, 
                properties, 
                scopeProperties, 
            };
            const { id } = await create({ locale: 'de' }, store);

            expect((await readAttributeRows(dataSource, id)).map((row) => [row.name, row.tenantId])).toEqual([['locale', 'a']]);
        });

        it('should copy a column of the parent onto a row column of another name', async () => {
            const store: AttributeStore = { ...STORE, scopeProperties: { name: 'tenantId' } };
            const { id, name } = await create({ locale: 'de' }, store);

            expect((await readAttributeRows(dataSource, id)).map((row) => row.tenantId)).toEqual([name]);
        });

        it('should read the scope of a parent that is saved without it from its row', async () => {
            const { id } = await create({ locale: 'de' });

            await save(Object.assign(accounts.create({ id }), { locale: 'de', theme: 'dark' }));

            expect((await readAttributeRows(dataSource, id)).map((row) => [row.name, row.tenantId])).toEqual([
                ['locale', 'a'],
                ['theme', 'a'],
            ]);
        });
    });

    describe('update date', () => {
        const wait = () => new Promise((resolve) => {
            setTimeout(resolve, 5); 
        });

        it('should store nothing and leave the update date for a write that changes no row', async () => {
            const { id } = await create({ locale: 'de', attributes: { a: 1, b: { c: 2 } } });
            const before = await load(id);
            const rows = await readAttributeRows(dataSource, id);

            await wait();
            await save(Object.assign(await load(id), {
                locale: 'de',
                theme: null,
                attributes: {
                    a: 1,
                    b: { c: 2 },
                    c: null,
                    d: undefined,
                },
            }));

            expect((await load(id)).updatedAt).toEqual(before.updatedAt);
            expect(await readAttributeRows(dataSource, id)).toEqual(rows);
        });

        it.each([
            ['sets a property', { locale: 'fr' }],
            ['deletes a property', { locale: null }],
            ['sets a custom attribute', { attributes: { a: 2 } }],
            ['deletes a custom attribute', { attributes: { a: null } }],
        ])('should set the update date for a write that only %s', async (_label, data) => {
            const { id } = await create({ locale: 'de', attributes: { a: 1 } });
            const before = await load(id);

            await wait();

            const saved = await save(Object.assign(await load(id), data));
            const after = await load(id);

            expect(after.updatedAt.getTime()).toBeGreaterThan(before.updatedAt.getTime());
            expect(saved.updatedAt).toBeInstanceOf(Date);
            expect(after.createdAt).toEqual(before.createdAt);
        });

        /** The seconds since the stored update date, by the clock of the database. */
        const readAge = async (id: string): Promise<number> => {
            const age = {
                postgres: 'EXTRACT(EPOCH FROM now()::timestamp - account."updatedAt")',
                mysql: 'TIMESTAMPDIFF(MICROSECOND, account.updatedAt, CURRENT_TIMESTAMP(6)) / 1000000',
            }[databaseType as string] ?? '(julianday(\'now\') - julianday(account.updatedAt)) * 86400';
            const row = await accounts.createQueryBuilder('account')
                .select(age, 'age')
                .where({ id })
                .getRawOne();

            return Number(row.age);
        };

        it('should stamp a write of the store alone with the clock of the database and answer what is stored', async () => {
            const { id } = await create({ locale: 'de' });

            // of a stale entity, which must not take the date back
            const stale = Object.assign(await load(id), { locale: 'fr', updatedAt: new Date(0) });
            const saved = await save(stale);
            const stored = await load(id);
            const age = await readAge(id);

            expect(age).toBeGreaterThan(-1);
            expect(age).toBeLessThan(5);
            expect(stored.updatedAt.getTime()).toBeGreaterThanOrEqual(stored.createdAt.getTime());
            expect(saved.updatedAt).toEqual(stored.updatedAt);
        });

        it.each<[string, NonNullable<AttributeStoreSaveOptions<Account>['write']>]>([
            ['saves without a reload', (repository, entity) => repository.save(entity, { reload: false })],
            ['saves a copy', async (repository, entity) => {
                await repository.save({ ...entity });

                return entity;
            }],
            ['updates the row', async (repository, entity) => {
                // the store has put the timestamp expression on the entity
                await repository.update({ id: entity.id }, { updatedAt: entity.updatedAt as unknown as () => string });

                return entity;
            }],
        ])('should leave the stored update date on the entity of a write of its own that %s', async (_label, write) => {
            const { id } = await create({ locale: 'de' });
            const entity = Object.assign(await load(id), { locale: 'fr' });

            const saved = await save(entity, STORE, { write });
            const stored = await load(id);

            expect(entity.updatedAt).toEqual(stored.updatedAt);
            expect(saved.updatedAt).toEqual(stored.updatedAt);
        });

        it('should set the update date for a write that only replaces a row away', async () => {
            const { id } = await create({ locale: 'de', theme: 'dark' });
            const before = await load(id);

            await wait();
            await save(Object.assign(await load(id), { locale: 'de' }), STORE, { replace: true });

            expect((await load(id)).updatedAt.getTime()).toBeGreaterThan(before.updatedAt.getTime());
            expect(await values(id)).toEqual({ locale: 'de' });
        });

        it('should tell whether a write would change a row', async () => {
            const { id } = await create({
                locale: 'de', 
                theme: 'dark', 
                attributes: { a: 1 }, 
            });
            const parent = { id, tenantId: 'a' };
            const changed = (input: Record<string, unknown>, replace?: boolean) => (
                isAttributeStoreChanged(dataSource.manager, STORE, parent, input, { replace })
            );

            expect(await changed({})).toBe(false);
            expect(await changed({ locale: 'de', attributes: { a: 1 } })).toBe(false);
            expect(await changed({ locale: undefined, attributes: { a: undefined, b: null } })).toBe(false);
            expect(await changed({ locale: 'fr' })).toBe(true);
            expect(await changed({ locale: null })).toBe(true);
            expect(await changed({ attributes: { a: '1' } })).toBe(true);
            expect(await changed({ attributes: { b: 1 } })).toBe(true);
            expect(await changed({ locale: 'de' }, true)).toBe(true);
            expect(await changed({ locale: 'de', theme: 'dark' }, true)).toBe(false);
            expect(await isAttributeStoreChanged(dataSource.manager, STORE, { id, tenantId: 'b' }, { locale: 'de' })).toBe(true);
        });
    });

    describe('capacity', () => {
        const fill = (count: number, prefix = 'k') => Object.fromEntries(
            Array.from({ length: count }, (_, i) => [`${prefix}${i}`, i]),
        );

        it('should hold a parent to the custom attributes of the store', async () => {
            const { id, name } = await create({ attributes: fill(ACCOUNT_CUSTOM_KEYS_MAX) });

            await expect(save(Object.assign(await load(id), { attributes: { extra: 1 } })))
                .rejects.toSatisfy(isEntityValidationError);

            // the refused write leaves the columns of the parent as well
            await expect(save(Object.assign(await load(id), { name: 'refused', attributes: { extra: 1 } })))
                .rejects.toThrow(`An entity holds at most ${ACCOUNT_CUSTOM_KEYS_MAX} custom attributes.`);

            expect((await load(id)).name).toBe(name);
            expect(Object.keys(await values(id, 'custom'))).toHaveLength(ACCOUNT_CUSTOM_KEYS_MAX);
        });

        it('should count a deletion against an addition, and no change of a stored key', async () => {
            const { id } = await create({ attributes: fill(ACCOUNT_CUSTOM_KEYS_MAX) });

            await save(Object.assign(await load(id), {
                attributes: {
                    ...fill(ACCOUNT_CUSTOM_KEYS_MAX), 
                    k1: null, 
                    other: 1, 
                }, 
            }));
            await save(Object.assign(await load(id), { attributes: { k0: 'changed' } }));

            expect(Object.keys(await values(id, 'custom')).sort()).toEqual(['k0', 'k2', 'k3', 'k4', 'other']);
        });

        it('should not count the properties', async () => {
            const { id } = await create({
                locale: 'de',
                theme: 'dark',
                secret: 'a',
                attributes: fill(ACCOUNT_CUSTOM_KEYS_MAX),
            });

            expect(Object.keys(await values(id))).toHaveLength(ACCOUNT_CUSTOM_KEYS_MAX + 3);
        });

        it('should refuse a new parent with more custom attributes than the store allows', async () => {
            const entity = Object.assign(accounts.create({ name: 'full' }), { attributes: fill(ACCOUNT_CUSTOM_KEYS_MAX + 1) });

            await expect(save(entity)).rejects.toSatisfy(isEntityValidationError);

            // counted before the write: also a driver without a transaction stores no parent
            expect(await accounts.countBy({ name: 'full' })).toBe(0);
            expect(await dataSource.getRepository(AccountAttributeEntity).count()).toBe(0);
        });

        it('should not count the keys a new parent deletes or leaves out', async () => {
            const { id } = await create({
                attributes: {
                    ...fill(ACCOUNT_CUSTOM_KEYS_MAX),
                    gone: null,
                    left: undefined,
                },
            });

            expect(Object.keys(await values(id, 'custom'))).toHaveLength(ACCOUNT_CUSTOM_KEYS_MAX);
        });

        it('should hold a parent to 100 custom attributes by default', async () => {
            const store: AttributeStore = { ...STORE, customKeysMax: undefined };
            const { id } = await create({ attributes: fill(100) }, store);

            await expect(save(Object.assign(await load(id), { attributes: { extra: 1 } }), store))
                .rejects.toThrow('An entity holds at most 100 custom attributes.');

            expect(Object.keys(await values(id, 'custom'))).toHaveLength(100);
        });
    });

    describe('failed write', () => {
        it('should leave the update date of the entity as it came', async () => {
            const taken = await create();
            const { id } = await create({ locale: 'de' });
            const entity = Object.assign(await load(id), { name: taken.name, locale: 'fr' });
            const { updatedAt } = entity;

            await expect(save(entity)).rejects.toThrow();

            expect(entity.updatedAt).toBe(updatedAt);

            // an entity that came without one has none afterwards
            const partial = Object.assign(accounts.create({ id, name: taken.name }), { locale: 'fr' });

            await expect(save(partial)).rejects.toThrow();

            expect(partial.updatedAt).toBeUndefined();
        });
    });

    describe('validation', () => {
        it.each(['__proto__', 'constructor', 'prototype'])('should refuse the name %s before anything is written', async (name) => {
            const attributes = JSON.parse(`{ "${name}": 1 }`);

            await expect(save(Object.assign(accounts.create({ name: 'foo' }), { attributes })))
                .rejects.toThrow(`An attribute can not be named ${name}.`);
            await expect(save(Object.defineProperty(accounts.create({ name: 'foo' }), name, { value: 1, enumerable: true }), OPEN))
                .rejects.toSatisfy(isEntityValidationError);

            expect(await accounts.count()).toBe(0);
        });

        it('should load no stored row of such a name onto an entity', async () => {
            const { id } = await create({ attributes: { a: 1 } });

            await dataSource.getRepository(AccountAttributeEntity).save(['__proto__', 'constructor'].flatMap((name) => [
                {
                    accountId: id,
                    name,
                    kind: 'custom' as const,
                    valueType: 'json' as const,
                    value: '{"polluted":true}',
                },
                {
                    accountId: id,
                    name,
                    kind: 'internal' as const,
                    valueType: 'json' as const,
                    value: '{"polluted":true}',
                },
            ]));

            const entity = await load(id);

            await hydrateAttributeStore(dataSource.manager, { ...OPEN, custom: true }, [entity], { custom: true });

            expect(entity.attributes).toEqual({ a: 1 });
            expect(Object.getPrototypeOf(entity.attributes)).toBe(Object.prototype);
            expect(Object.getPrototypeOf(entity)).toBe(AccountEntity.prototype);
            expect(entity.constructor).toBe(AccountEntity);
            expect(({} as Record<string, unknown>).polluted).toBeUndefined();
        });

        it.each([
            ['null', null],
            ['an array', [1]],
            ['a string', 'a'],
        ])('should refuse custom attributes that are %s before anything is written', async (_label, attributes) => {
            const entity = Object.assign(accounts.create({ name: 'foo' }), { attributes });

            await expect(save(entity)).rejects.toSatisfy(isEntityValidationError);
            expect(await accounts.count()).toBe(0);
        });

        it.each([
            ['empty', ''],
            ['too long', 'x'.repeat(256)],
        ])('should refuse a name that is %s before anything is written', async (_label, name) => {
            await expect(save(Object.assign(accounts.create({ name: 'foo' }), { attributes: { [name]: 1 } })))
                .rejects.toSatisfy(isEntityValidationError);
            await expect(save(Object.assign(accounts.create({ name: 'foo' }), { [name]: 1 }), OPEN))
                .rejects.toSatisfy(isEntityValidationError);

            expect(await accounts.count()).toBe(0);
        });

        it('should accept a name of 255 characters', async () => {
            const name = 'x'.repeat(255);
            const { id } = await create({ attributes: { [name]: 1 } });

            expect(await values(id)).toEqual({ [name]: '1' });
        });

        it.each(['a b', 'a..b', '-a', 'a.constructor'])('should refuse the custom key %j and leave the parent as it is', async (key) => {
            const { id, name } = await create({ attributes: { a: 1 } });

            await expect(save(Object.assign(accounts.create({ name: 'foo' }), { attributes: { [key]: 1 } })))
                .rejects.toSatisfy(isEntityValidationError);
            await expect(save(Object.assign(await load(id), { name: 'refused', attributes: { [key]: 1 } })))
                .rejects.toSatisfy(isEntityValidationError);

            expect(await accounts.count()).toBe(1);
            expect((await load(id)).name).toBe(name);
            expect(await values(id, 'custom')).toEqual({ a: '1' });
        });

        it('should delete a stored row whose key is invalid, and ignore an undefined one', async () => {
            const { id } = await create({ attributes: { a: 1 } });

            await dataSource.getRepository(AccountAttributeEntity).save({
                accountId: id,
                name: 'a b',
                kind: 'custom',
                valueType: 'number',
                value: '1',
            });

            await save(Object.assign(await load(id), { attributes: { 'a b': undefined } }));

            expect(await values(id, 'custom')).toEqual({ a: '1', 'a b': '1' });

            // a save that carries the stored key is refused until it is deleted
            const { attributes } = await hydrate(id);

            await expect(save(Object.assign(await load(id), { attributes }))).rejects.toSatisfy(isEntityValidationError);

            await save(Object.assign(await load(id), { attributes: { 'a b': null } }));

            expect(await values(id, 'custom')).toEqual({ a: '1' });
        });

        it('should hold a custom value to 4096 characters by default', async () => {
            const { id, name } = await create({ attributes: { a: 'x'.repeat(4096) } });

            await expect(save(Object.assign(await load(id), { name: 'refused', attributes: { a: 'x'.repeat(4097) } })))
                .rejects.toThrow('The value of a custom attribute has to be stored as a text of at most 4096 characters.');

            expect((await load(id)).name).toBe(name);
            expect(await values(id, 'custom')).toEqual({ a: 'x'.repeat(4096) });
        });

        it('should hold the encoded text of a custom value to the bound of the store', async () => {
            const store: AttributeStore = { ...STORE, customValueLengthMax: 5 };
            const { id } = await create({ attributes: { a: ['a'] } }, store);

            await expect(save(Object.assign(await load(id), { attributes: { a: ['ab'] } }), store))
                .rejects.toSatisfy(isEntityValidationError);

            expect(await values(id, 'custom')).toEqual({ a: '["a"]' });
        });

        it('should save an entity that carries an unchanged custom value over the bound', async () => {
            const store: AttributeStore = { ...STORE, customValueLengthMax: 3 };
            const { id } = await create({ attributes: { a: 'abcd', b: 1 } });
            const entity = await hydrate(id, store);

            entity.name = 'renamed';
            entity.attributes = { ...entity.attributes, b: 2 };

            await save(entity, store);

            expect((await load(id)).name).toBe('renamed');
            expect(await values(id, 'custom')).toEqual({ a: 'abcd', b: '2' });
        });

        it('should save an entity that carries an unchanged custom value over the bound of a row without a type', async () => {
            const store: AttributeStore = { ...STORE, customValueLengthMax: 3 };
            const { id } = await create();

            await dataSource.getRepository(AccountAttributeEntity).save({
                accountId: id,
                name: 'a',
                value: 'abcd',
            });

            const entity = await hydrate(id, store);

            expect(entity.attributes).toEqual({ a: 'abcd' });

            entity.name = 'renamed';

            await save(entity, store);

            expect((await load(id)).name).toBe('renamed');

            await expect(save(Object.assign(await load(id), { attributes: { a: 'abce' } }), store))
                .rejects.toSatisfy(isEntityValidationError);
        });

        it.each([
            ['a changed value', { a: 'abce' }],
            ['the same text of another type', { b: '1234' }],
            ['the value of another key', { c: 'abcd' }],
            ['a value without a text', { a: () => 1 }],
        ])('should refuse %s over the bound before the entity is written', async (_, attributes) => {
            const store: AttributeStore = { ...STORE, customValueLengthMax: 3 };
            const { id, name } = await create({ attributes: { a: 'abcd', b: 1234 } });
            const parent = { id, tenantId: 'a' };

            await expect(save(Object.assign(await load(id), { name: 'refused', attributes }), store))
                .rejects.toSatisfy(isEntityValidationError);
            await expect(writeAttributeStore(dataSource.manager, store, parent, { attributes }))
                .rejects.toSatisfy(isEntityValidationError);
            await expect(isAttributeStoreChanged(dataSource.manager, store, parent, { attributes }))
                .rejects.toSatisfy(isEntityValidationError);

            expect((await load(id)).name).toBe(name);
            expect(await values(id, 'custom')).toEqual({ a: 'abcd', b: '1234' });
        });

        it('should refuse a custom value over the bound before a property of the same input is written', async () => {
            const store: AttributeStore = { ...STORE, customValueLengthMax: 3 };
            const { id } = await create({ locale: 'de', attributes: { a: 'abcd' } });
            const parent = { id, tenantId: 'a' };
            const input = { locale: 'fr', attributes: { a: 'abce' } };

            await expect(isAttributeStoreChanged(dataSource.manager, store, parent, input))
                .rejects.toSatisfy(isEntityValidationError);
            await expect(writeAttributeStore(dataSource.manager, store, parent, input))
                .rejects.toSatisfy(isEntityValidationError);

            expect(await values(id)).toEqual({ locale: 'de', a: 'abcd' });
        });

        it('should refuse a new entity with a value over the bound before it is written', async () => {
            const store: AttributeStore = { ...STORE, customValueLengthMax: 3 };

            await expect(create({ attributes: { a: 'abcd' } }, store)).rejects.toSatisfy(isEntityValidationError);

            expect(await accounts.count()).toBe(0);
        });

        it('should check neither the key grammar nor the value of a property', async () => {
            const { id } = await create({ 'a b': 'x'.repeat(4097) }, OPEN);

            expect(await values(id, 'internal')).toEqual({ 'a b': 'x'.repeat(4097) });
        });

        it('should ignore the custom attributes of a store that serves none', async () => {
            const store: AttributeStore = { ...STORE, custom: false };
            const { id } = await create({ locale: 'de', attributes: 'ignored' }, store);

            expect(await values(id)).toEqual({ locale: 'de' });
        });
    });
});
