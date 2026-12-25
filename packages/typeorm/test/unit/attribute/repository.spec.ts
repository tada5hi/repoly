/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import { randomUUID } from 'node:crypto';
import {
    defineQuery,
    eq,
    inArray,
    not,
    or,
} from '@rapiq/core';
import type { AttributeValue } from 'repoly';
import { isEntityConflictError, isEntityNotFoundError, isEntityValidationError } from 'repoly';
import type { DataSource } from 'typeorm';
import { isRowLockSupported } from 'typeorm-extension';
import {
    afterEach,
    beforeEach,
    describe,
    expect,
    expectTypeOf,
    it,
} from 'vitest';
import type { TypeormAttributeRepositoryOptions } from '../../../src';
import { hashAttributeValue } from '../../../src';
import { readAttributeRows } from '../../attribute';
import { AccountEntity } from '../../data/account';
import { AccountAttributeEntity } from '../../data/account-attribute';
import { AccountAttributeRepository } from '../../data/account-attribute-repository';
import { ACCOUNT_ATTRIBUTE_STORE, ACCOUNT_CUSTOM_KEYS_MAX, AccountRepository } from '../../data/account-repository';
import { createTestDataSource, databaseType } from '../../data-source';
import { isRowLocked, waitForBlockedStatement } from '../../lock';

describe('attribute/repository', () => {
    let dataSource: DataSource;
    let accounts: AccountRepository;
    let attributes: AccountAttributeRepository;
    let accountId: string;

    const add = (name: string, value: AttributeValue, parentId = accountId) => attributes.save(attributes.create({
        accountId: parentId,
        name,
        value,
    }));

    const fill = async (count: number, parentId = accountId) => {
        for (let i = 0; i < count; i++) {
            await add(`k${i}`, i, parentId);
        }
    };

    const count = (parentId = accountId) => dataSource.getRepository(AccountAttributeEntity).countBy({
        accountId: parentId,
        kind: 'custom',
    });

    beforeEach(async () => {
        dataSource = await createTestDataSource([AccountEntity, AccountAttributeEntity]);
        accounts = new AccountRepository(dataSource.getRepository(AccountEntity));
        attributes = new AccountAttributeRepository(dataSource.getRepository(AccountAttributeEntity));

        ({ id: accountId } = await accounts.insert(accounts.create({
            name: 'foo', 
            tenantId: 'a', 
            locale: 'de', 
        })));
    });

    afterEach(async () => {
        if (dataSource.isInitialized) {
            await dataSource.destroy();
        }
    });

    describe('reads', () => {
        it('should serve the custom rows only', async () => {
            const { id } = await add('department', 'sales');
            const [internal] = await readAttributeRows(dataSource, accountId, 'internal');

            expect(internal?.name).toBe('locale');

            expect(await attributes.findOneById(internal!.id)).toBeNull();
            expect(await attributes.findOneBy({ id: internal!.id })).toBeNull();
            expect((await attributes.findManyBy({ accountId })).map((row) => row.id)).toEqual([id]);

            const { data, meta } = await attributes.findMany(defineQuery());

            expect(data.map((row) => row.id)).toEqual([id]);
            expect(meta.total).toBe(1);
            expect(await attributes.findOneByQuery(internal!.id)).toBeNull();
        });

        it('should serve no internal row through a condition of the caller', async () => {
            const { id } = await add('department', 'sales');
            const [internal] = await readAttributeRows(dataSource, accountId, 'internal');

            for (const where of [
                or(eq('name', 'department'), eq('kind', 'internal')),
                or(eq('id', id), eq('id', internal!.id)),
                not(eq('name', 'missing')),
                inArray('kind', ['custom', 'internal']),
                {},
            ]) {
                expect((await attributes.findManyBy(where)).map((row) => row.id)).toEqual([id]);
                expect(await attributes.findOneBy(where)).toMatchObject({ id, value: 'sales' });
            }

            expect(await attributes.findManyBy({ kind: 'internal' })).toEqual([]);
            expect(await attributes.findOneBy(eq('name', 'locale'))).toBeNull();
            await expect(attributes.findManyBy({ name: undefined })).rejects.toThrow(TypeError);
        });

        it.each<[string, AttributeValue]>([
            ['a string', 'Foo'],
            ['a string that reads as a number', '007'],
            ['a number', 12.5],
            ['a boolean', false],
            ['an array', ['a', 1]],
            ['an object', { a: { b: 1 } }],
            ['null', null],
        ])('should read %s back as it was written, with every read', async (_label, value) => {
            const { id } = await add('key', value);

            expect((await attributes.findOneById(id))?.value).toEqual(value);
            expect((await attributes.findOneBy({ accountId, name: 'key' }))?.value).toEqual(value);
            expect((await attributes.findManyBy({ id }))[0]?.value).toEqual(value);
            expect((await attributes.findMany(defineQuery())).data[0]?.value).toEqual(value);
            expect((await attributes.findOneByQuery(id))?.value).toEqual(value);
        });

        it('should decode a value once', async () => {
            // an untyped row is read by its text: '"5"' is the text 5, which read again is a number
            const { id } = await dataSource.getRepository(AccountAttributeEntity).save({
                accountId,
                name: 'legacy',
                value: '"5"',
            });

            expect((await attributes.findOneById(id))?.value).toBe('5');
            expect((await attributes.findOneByQuery(id))?.value).toBe('5');
        });

        it('should decode the value of a projection that leaves its type out', async () => {
            await add('level', 3);

            const { data } = await attributes.findMany(defineQuery({ fields: ['name', 'value'] }));

            expect(data).toMatchObject([{ name: 'level', value: 3 }]);
        });

        it('should never select the hash', async () => {
            const { id } = await add('level', 3);

            expect((await attributes.findOneById(id))?.valueHash).toBeUndefined();
            expect((await attributes.findMany(defineQuery())).data[0]?.valueHash).toBeUndefined();
        });

        it('should never serve an internal row by name', async () => {
            const named = new AccountAttributeRepository(
                dataSource.getRepository(AccountAttributeEntity),
                { nameProperty: 'name' },
            );
            const { id } = await add('level', 3);
            const [internal] = await readAttributeRows(dataSource, accountId, 'internal');

            expect(internal?.name).toBe('locale');

            expect(await named.findOneByName('locale')).toBeNull();
            expect(await named.findOneByIdOrName('locale')).toBeNull();
            expect(await named.findOneByIdOrName(internal!.id)).toBeNull();
            expect(await named.findOneByQuery('locale')).toBeNull();

            expect(await named.findOneByName('level')).toMatchObject({ id, value: 3 });
            expect(await named.findOneByIdOrName('level')).toMatchObject({ id, value: 3 });
        });

        it('should answer no lookup by name', async () => {
            await add('level', 3);

            expect(await attributes.findOneByName('level')).toBeNull();
        });
    });

    describe('writes', () => {
        it('should leave the row an insert is handed as it was', async () => {
            const entity = Object.freeze(attributes.create({
                accountId,
                name: 'key',
                value: 'Foo',
            }));
            const before = { ...entity };

            const inserted = await attributes.insert(entity);

            expect(inserted).not.toBe(entity);
            expect(inserted).toBeInstanceOf(AccountAttributeEntity);
            expect(inserted).toMatchObject({
                id: expect.any(String),
                kind: 'custom',
                value: 'Foo',
            });
            expect({ ...entity }).toStrictEqual(before);
        });

        it.each(['save', 'insert'] as const)('should store the encoded form of a row and answer the decoded one (%s)', async (method) => {
            const value = { a: [1, 'B'] };
            const entity = attributes.create({
                accountId,
                name: 'key',
                value,
                kind: 'internal',
            });

            const saved = await attributes[method](entity);

            // `insert` writes a copy
            expect(saved === entity).toBe(method === 'save');
            expect(saved.value).toEqual(value);
            expect(saved.id).toEqual(expect.any(String));
            expect(saved.valueHash).toBeUndefined();
            expect(saved).toMatchObject({ kind: 'custom', valueType: 'json' });

            const [row] = await readAttributeRows(dataSource, accountId, 'custom');

            expect(row).toMatchObject({
                id: saved.id,
                name: 'key',
                kind: 'custom',
                valueType: 'json',
                value: '{"a":[1,"B"]}',
                valueHash: hashAttributeValue('{"a":[1,"B"]}'),
            });
        });

        it('should update a stored row and keep its value decoded', async () => {
            const row = await add('level', 3);
            const loaded = await attributes.findOneById(row.id);

            const saved = await attributes.save(attributes.merge(loaded!, { value: 'high' }));

            expect(saved.value).toBe('high');
            expect(await readAttributeRows(dataSource, accountId, 'custom')).toMatchObject([{
                id: row.id,
                valueType: 'string',
                value: 'high',
                valueHash: hashAttributeValue('high'),
            }]);
        });

        it('should store a row with an id of its own with insert', async () => {
            const id = randomUUID();

            await attributes.insert(attributes.create({
                id,
                accountId,
                name: 'level',
                value: 3,
            }));

            expect((await attributes.findOneById(id))?.value).toBe(3);

            await expect(attributes.insert(attributes.create({
                id,
                accountId,
                name: 'other',
                value: 4,
            }))).rejects.toSatisfy(isEntityConflictError);
        });

        it('should answer a name the parent holds already with a conflict', async () => {
            await add('level', 3);

            const error = await add('level', 4).catch((e: unknown) => e);

            expect(isEntityConflictError(error)).toBe(true);
            expect((error as Error).message).toBe('The account attribute already exists.');
        });

        it.each(['save', 'insert'] as const)('should refuse a parent that is not stored (%s)', async (method) => {
            const parentId = randomUUID();

            const error = await attributes[method](attributes.create({
                accountId: parentId,
                name: 'level',
                value: 3,
            })).catch((e: unknown) => e);

            expect(isEntityValidationError(error)).toBe(true);
            expect((error as Error).message).toBe(`The parent of the account attribute (accountId ${parentId}) is not stored.`);
            expect(await count(parentId)).toBe(0);
        });

        it('should refuse to move a row to a parent that is not stored', async () => {
            const { id } = await add('level', 3);

            await expect(attributes.save(attributes.create({ id, accountId: randomUUID() })))
                .rejects.toSatisfy(isEntityValidationError);
            expect(await count()).toBe(1);
        });

        it('should remove a custom row by its id alone', async () => {
            const { id } = await add('level', 3);

            await attributes.remove(attributes.create({ id }));

            expect(await count()).toBe(0);
        });

        it('should remove no internal row, and ignore one that is not stored', async () => {
            const [internal] = await readAttributeRows(dataSource, accountId, 'internal');
            const entity = attributes.create({ id: internal!.id });

            await attributes.remove(entity);
            await attributes.remove(attributes.create({ id: randomUUID() }));
            await attributes.remove(attributes.create({ id: 'foo' }));
            await attributes.remove(attributes.create({ name: 'locale' }));

            expect(entity.id).toBe(internal!.id);
            expect((await readAttributeRows(dataSource, accountId, 'internal')).map((row) => row.id)).toEqual([internal!.id]);
        });

        it('should serve a property and a custom row of the same name', async () => {
            const row = await add('locale', 'fr');

            expect((await attributes.findOneById(row.id))?.value).toBe('fr');
            expect((await accounts.findOneById(accountId))).toMatchObject({ locale: 'de', attributes: { locale: 'fr' } });
        });

        it('should be found by a filter of its parent', async () => {
            await add('Department', 'Sales');

            const { data } = await accounts.findMany(defineQuery({ filters: { 'attributes.Department': 'sales' } }));

            expect(data.map((entity) => entity.id)).toEqual([accountId]);
        });
    });

    describe('store', () => {
        it('should take the store of the parent alone', () => {
            expectTypeOf<TypeormAttributeRepositoryOptions>().toHaveProperty('store');
            expectTypeOf<TypeormAttributeRepositoryOptions>().not.toHaveProperty('attributes');
        });

        const hashes = async () => Object.fromEntries(
            (await readAttributeRows(dataSource, accountId, 'custom')).map((row) => [row.name, row.valueHash]),
        );

        it('should store no hash for a name the store lists as unhashed, with every write', async () => {
            const row = await add('secret', 's3cret');

            await add('level', 3);

            expect(await hashes()).toEqual({ secret: null, level: hashAttributeValue('3') });

            await attributes.save(attributes.merge((await attributes.findOneById(row.id))!, { value: 'changed' }));
            // the name is the one of the stored row
            await attributes.save(attributes.create({ id: row.id, value: 'again' }));

            expect(await hashes()).toEqual({ secret: null, level: hashAttributeValue('3') });

            await attributes.insert(attributes.create({
                accountId: (await accounts.insert(accounts.create({ name: 'bar' }))).id,
                name: 'secret',
                value: 's3cret',
            }));

            expect((await readAttributeRows(dataSource, accountId, 'custom'))[1]).toMatchObject({ value: 'again', valueHash: null });
        });

        it('should keep the hash of a secret the parent wrote away', async () => {
            const parent = await accounts.findOneBy({ id: accountId });

            await accounts.save(accounts.merge(parent!, { attributes: { secret: 'a' } }));

            const row = await attributes.findOneBy({ accountId, name: 'secret' });

            await attributes.save(attributes.merge(row!, { value: 'b' }));

            expect(await hashes()).toEqual({ secret: null });
        });

        it.each(['save', 'insert'] as const)('should set the scope properties of a row to the ones of its parent (%s)', async (method) => {
            const row = await attributes[method](attributes.create({
                accountId,
                name: 'level',
                value: 3,
            }));
            const other = await attributes[method](attributes.create({
                accountId,
                name: 'other',
                value: 4,
                tenantId: 'foreign',
            }));

            expect(row.tenantId).toBe('a');
            expect(other.tenantId).toBe('a');
            expect((await readAttributeRows(dataSource, accountId, 'custom')).map((entity) => entity.tenantId)).toEqual(['a', 'a']);
        });

        it('should set the scope properties of an updated row to the ones of its parent', async () => {
            const { id } = await add('level', 3);

            await dataSource.getRepository(AccountAttributeEntity).update({ id }, { tenantId: 'stale' });

            const saved = await attributes.save(attributes.create({
                id, 
                value: 4, 
                tenantId: 'foreign', 
            }));

            expect(saved.tenantId).toBe('a');
            expect((await readAttributeRows(dataSource, accountId, 'custom'))[0]?.tenantId).toBe('a');
        });

        it.each(['__proto__', 'constructor', 'prototype'])('should refuse a row named %s', async (name) => {
            await expect(add(name, 1)).rejects.toThrow(`An attribute can not be named ${name}.`);

            expect(await count()).toBe(0);
        });

        it('should refuse a row whose key is invalid, and one whose value is too long', async () => {
            await expect(add('a b', 1)).rejects.toSatisfy(isEntityValidationError);
            await expect(add('a', 'x'.repeat(4097))).rejects.toSatisfy(isEntityValidationError);
            await expect(attributes.insert(attributes.create({
                accountId, 
                name: 'a..b', 
                value: 1, 
            }))).rejects.toSatisfy(isEntityValidationError);

            expect(await count()).toBe(0);

            const { id } = await add('a', 'x'.repeat(4096));

            await expect(attributes.save(attributes.create({ id, name: 'a b' }))).rejects.toSatisfy(isEntityValidationError);
            await expect(attributes.save(attributes.create({ id, value: 'x'.repeat(4097) }))).rejects.toSatisfy(isEntityValidationError);

            expect(await readAttributeRows(dataSource, accountId, 'custom')).toMatchObject([{ name: 'a', value: 'x'.repeat(4096) }]);
        });

        it('should hold a value to the bound of the store', async () => {
            const store = { ...ACCOUNT_ATTRIBUTE_STORE, customValueLengthMax: 3 };
            const bounded = new AccountAttributeRepository(dataSource.getRepository(AccountAttributeEntity), { store });

            await expect(bounded.save(bounded.create({
                accountId, 
                name: 'a', 
                value: 'abcd', 
            }))).rejects.toSatisfy(isEntityValidationError);

            expect(await bounded.save(bounded.create({
                accountId, 
                name: 'a', 
                value: 'abc', 
            }))).toMatchObject({ value: 'abc' });
        });

        it('should keep an unchanged value over the bound, and refuse a changed one', async () => {
            const row = await add('a', 'abcd');
            const store = { ...ACCOUNT_ATTRIBUTE_STORE, customValueLengthMax: 3 };
            const bounded = new AccountAttributeRepository(dataSource.getRepository(AccountAttributeEntity), { store });
            const loaded = (await bounded.findOneBy({ id: row.id }))!;

            loaded.name = 'renamed';

            expect(await bounded.save(loaded)).toMatchObject({ name: 'renamed', value: 'abcd' });

            await expect(bounded.save(bounded.create({ id: row.id, value: 'abce' }))).rejects.toSatisfy(isEntityValidationError);

            expect(await readAttributeRows(dataSource, accountId, 'custom')).toMatchObject([{ name: 'renamed', value: 'abcd' }]);
        });

        it('should keep an unchanged value over the bound of a row without a type', async () => {
            const { id } = await dataSource.getRepository(AccountAttributeEntity).save({
                accountId,
                name: 'a',
                value: 'abcd',
            });
            const store = { ...ACCOUNT_ATTRIBUTE_STORE, customValueLengthMax: 3 };
            const bounded = new AccountAttributeRepository(dataSource.getRepository(AccountAttributeEntity), { store });
            const loaded = (await bounded.findOneBy({ id }))!;

            expect(loaded).toMatchObject({ valueType: 'legacy', value: 'abcd' });

            // the row as read: its value encodes as a text, the stored type is another
            expect(await bounded.save(loaded)).toMatchObject({ value: 'abcd' });

            await expect(bounded.save(bounded.create({ id, value: 'abce' }))).rejects.toSatisfy(isEntityValidationError);
        });

        it('should compare the type of a value over the bound', async () => {
            const { id } = await add('a', 1234);
            const store = { ...ACCOUNT_ATTRIBUTE_STORE, customValueLengthMax: 3 };
            const bounded = new AccountAttributeRepository(dataSource.getRepository(AccountAttributeEntity), { store });

            await expect(bounded.save(bounded.create({ id, value: '1234' }))).rejects.toSatisfy(isEntityValidationError);

            expect(await bounded.save(bounded.create({ id, value: 1234 }))).toMatchObject({ value: 1234 });
        });
    });

    describe('partial update', () => {
        it('should keep the stored value of an update that leaves the value out', async () => {
            const { id } = await add('level', 3);

            const saved = await attributes.save(attributes.create({
                id, 
                accountId, 
                name: 'renamed', 
            }));

            expect(saved).toMatchObject({
                id,
                name: 'renamed',
                value: 3,
                valueType: 'number',
            });
            expect(await readAttributeRows(dataSource, accountId, 'custom')).toMatchObject([{
                name: 'renamed',
                value: '3',
                valueType: 'number',
                valueHash: hashAttributeValue('3'),
            }]);
        });

        it('should keep the value of a row a projection read without it', async () => {
            await add('level', { a: 1 });

            const { data } = await attributes.findMany(defineQuery({ fields: ['name'] }));

            expect(data[0]?.value).toBeUndefined();

            await attributes.save(attributes.merge(data[0]!, { name: 'renamed' }));

            expect((await attributes.findOneBy({ accountId, name: 'renamed' }))?.value).toEqual({ a: 1 });
        });

        it('should store null for an update that names it', async () => {
            const { id } = await add('level', 3);

            await attributes.save(attributes.create({ id, value: null }));

            expect(await readAttributeRows(dataSource, accountId, 'custom')).toMatchObject([{ value: 'null', valueType: 'json' }]);
        });

        it('should update a row that leaves its parent out, also at the bound', async () => {
            await fill(ACCOUNT_CUSTOM_KEYS_MAX);

            const current = await attributes.findOneBy({ accountId, name: 'k1' });
            const saved = await attributes.save(attributes.create({ id: current!.id, value: 'updated' }));

            expect(saved).toMatchObject({
                accountId,
                name: 'k1',
                value: 'updated',
                tenantId: 'a',
            });
            expect((await attributes.findOneById(current!.id))).toMatchObject({ accountId, value: 'updated' });
            expect(await count()).toBe(ACCOUNT_CUSTOM_KEYS_MAX);
        });

        it('should answer what is stored after an update that changes the type and the parent', async () => {
            const other = await accounts.insert(accounts.create({ name: 'bar', tenantId: 'b' }));
            const { id } = await add('level', 3);

            await new Promise((resolve) => {
                setTimeout(resolve, 5);
            });

            const saved = await attributes.save(attributes.create({
                id, 
                accountId: other.id, 
                value: 'text', 
            }));
            const [row] = await readAttributeRows(dataSource, other.id, 'custom');

            expect(row).toMatchObject({
                id,
                name: 'level',
                valueType: 'string',
                value: 'text',
                tenantId: 'b',
            });
            expect(saved).toMatchObject({
                id,
                accountId: other.id,
                name: 'level',
                kind: 'custom',
                valueType: 'string',
                value: 'text',
                tenantId: 'b',
                createdAt: row!.createdAt,
            });
            expect(saved.updatedAt).toEqual(row!.updatedAt);

            // saving what was answered again changes nothing
            await attributes.save(saved);

            expect((await readAttributeRows(dataSource, other.id, 'custom'))[0]?.updatedAt).toEqual(row!.updatedAt);
        });

        it('should answer the stored columns an update leaves out, and store them again as they are', async () => {
            const raw = dataSource.getRepository(AccountAttributeEntity);
            const { id } = await add('level', 3);

            await raw.update({ id }, {
                note: 'keep me', 
                origin: 'import', 
                contact: { email: 'a@b.c' }, 
            });

            const saved = await attributes.save(attributes.create({ id, value: 'w' }));

            expect(saved).toMatchObject({
                id,
                accountId,
                name: 'level',
                value: 'w',
                valueType: 'string',
                note: 'keep me',
                contact: { email: 'a@b.c' },
            });
            // a column no read selects is none of the answer
            expect(saved.origin).toBeUndefined();

            const [row] = await readAttributeRows(dataSource, accountId, 'custom');

            await attributes.save(saved);

            const stored = await raw.createQueryBuilder('attribute')
                .addSelect('attribute.origin')
                .where({ id })
                .getOneOrFail();

            expect(stored).toMatchObject({
                note: 'keep me',
                origin: 'import',
                contact: { email: 'a@b.c' },
                value: 'w',
                updatedAt: row!.updatedAt,
            });
        });

        it('should never store a hash the caller hands in', async () => {
            const { id } = await add('level', 3);
            const secret = await add('secret', 'a');
            const hashes = async () => (await readAttributeRows(dataSource, accountId, 'custom')).map((row) => row.valueHash);

            // the same value, another one, and an unhashed name
            await attributes.save(attributes.create({
                id, 
                value: 3, 
                valueHash: 'bogus', 
            }));
            await attributes.save(attributes.create({
                id: secret.id, 
                value: 'a', 
                valueHash: 'bogus', 
            }));

            expect(await hashes()).toEqual([hashAttributeValue('3'), null]);

            const saved = await attributes.save(attributes.create({
                id, 
                value: 'w', 
                valueHash: 'bogus', 
            }));

            expect(saved.valueHash).toBeUndefined();
            expect(await hashes()).toEqual([hashAttributeValue('w'), null]);

            const inserted = await attributes.insert(attributes.create({
                accountId,
                name: 'other',
                value: 1,
                valueHash: 'bogus',
            }));

            expect(inserted.valueHash).toBeUndefined();
            expect((await hashes())[1]).toBe(hashAttributeValue('1'));
        });

        it('should answer the stored update date of an update that changes nothing', async () => {
            const { id } = await add('level', 3);
            const [row] = await readAttributeRows(dataSource, accountId, 'custom');

            const saved = await attributes.save(attributes.create({ id }));

            expect(saved.updatedAt).toEqual(row!.updatedAt);
            expect(saved).toMatchObject({
                name: 'level', 
                value: 3, 
                valueType: 'number', 
            });
        });

        it('should drop the hash of a row that is renamed to an unhashed name without its value', async () => {
            const { id } = await add('level', 3);

            const saved = await attributes.save(attributes.create({ id, name: 'secret' }));

            expect(saved).toMatchObject({
                name: 'secret', 
                value: 3, 
                valueType: 'number', 
            });
            expect(await readAttributeRows(dataSource, accountId, 'custom')).toMatchObject([{
                name: 'secret',
                value: '3',
                valueType: 'number',
                valueHash: null,
            }]);
        });

        it('should hash a row that is renamed away from an unhashed name without its value', async () => {
            const { id } = await add('secret', 'S3cret');

            await attributes.save(attributes.create({ id, name: 'public' }));

            expect(await readAttributeRows(dataSource, accountId, 'custom')).toMatchObject([{
                name: 'public',
                value: 'S3cret',
                valueHash: hashAttributeValue('s3cret'),
            }]);
        });

        it.each(['save', 'insert'] as const)('should refuse a new row that names no parent before any query (%s)', async (method) => {
            await dataSource.destroy();

            const error = await attributes[method](attributes.create({ name: 'level', value: 3 })).catch((e: unknown) => e);

            expect(isEntityValidationError(error)).toBe(true);
            expect((error as Error).message).toBe('The account attribute has to name its parent (accountId).');
        });

        it('should refuse the partial update of a row that is not stored', async () => {
            await expect(attributes.save(attributes.create({ id: randomUUID(), value: 1 })))
                .rejects.toSatisfy(isEntityNotFoundError);

            expect(await count()).toBe(0);
        });
    });

    describe('capacity', () => {
        it('should hold a parent to the custom rows of the options', async () => {
            await fill(ACCOUNT_CUSTOM_KEYS_MAX);

            const error = await add('extra', 1).catch((e: unknown) => e);

            expect(isEntityValidationError(error)).toBe(true);
            expect((error as Error).message).toBe(`An entity holds at most ${ACCOUNT_CUSTOM_KEYS_MAX} custom attributes.`);

            await expect(attributes.insert(attributes.create({
                accountId,
                name: 'extra',
                value: 1,
            }))).rejects.toSatisfy(isEntityValidationError);

            expect(await count()).toBe(ACCOUNT_CUSTOM_KEYS_MAX);
        });

        it('should count the rows of the parent alone, and no property', async () => {
            const other = await accounts.insert(accounts.create({
                name: 'bar', 
                locale: 'de', 
                theme: 'dark', 
            }));

            await fill(ACCOUNT_CUSTOM_KEYS_MAX);
            await fill(ACCOUNT_CUSTOM_KEYS_MAX, other.id);

            expect(await count(other.id)).toBe(ACCOUNT_CUSTOM_KEYS_MAX);
        });

        it('should update a row of a parent at the bound', async () => {
            await fill(ACCOUNT_CUSTOM_KEYS_MAX);

            const current = await attributes.findOneBy({ accountId, name: 'k1' });

            await expect(attributes.save(attributes.merge(current!, { value: 'updated' })))
                .resolves.toMatchObject({ value: 'updated' });
        });

        // delete x, create y, then save x would hold one more than the bound
        it('should refuse a stale update of a deleted row at the bound', async () => {
            await fill(ACCOUNT_CUSTOM_KEYS_MAX);

            const stale = await attributes.findOneBy({ accountId, name: 'k0' });
            const current = await attributes.findOneBy({ accountId, name: 'k0' });

            await attributes.remove(current!);
            await add('replacement', 1);

            const error = await attributes.save(attributes.merge(stale!, { value: 'changed' })).catch((e: unknown) => e);

            expect(isEntityNotFoundError(error)).toBe(true);
            expect((error as Error).message).toBe('The account attribute could not be found.');
            expect(await count()).toBe(ACCOUNT_CUSTOM_KEYS_MAX);
        });

        it('should refuse the update of an internal row', async () => {
            const [internal] = await readAttributeRows(dataSource, accountId, 'internal');

            await expect(attributes.save(attributes.create({
                id: internal!.id,
                accountId,
                name: 'locale',
                value: 'fr',
            }))).rejects.toSatisfy(isEntityNotFoundError);

            expect((await accounts.findOneById(accountId))?.locale).toBe('de');
        });

        it('should refuse an update that moves a row to a parent at the bound', async () => {
            const other = await accounts.insert(accounts.create({ name: 'bar' }));
            const row = await add('moved', 1, other.id);

            await fill(ACCOUNT_CUSTOM_KEYS_MAX);

            await expect(attributes.save(attributes.merge((await attributes.findOneById(row.id))!, { accountId })))
                .rejects.toSatisfy(isEntityValidationError);

            expect(await count()).toBe(ACCOUNT_CUSTOM_KEYS_MAX);
            expect(await count(other.id)).toBe(1);
        });
    });

    describe.skipIf(!isRowLockSupported(databaseType))('with row locks', () => {
        it('should make a second writer wait for the first and count what it stored', async () => {
            await fill(ACCOUNT_CUSTOM_KEYS_MAX - 1);

            let second: Promise<PromiseSettledResult<unknown>[]> | undefined;

            await attributes.transaction(async (tx) => {
                await tx.save(tx.create({
                    accountId,
                    name: 'first',
                    value: 1,
                }));

                second = Promise.allSettled([add('second', 2)]);

                await waitForBlockedStatement(dataSource);
            });

            const [result] = await second!;

            expect(result?.status).toBe('rejected');
            expect(isEntityValidationError((result as PromiseRejectedResult).reason)).toBe(true);
            expect(await count()).toBe(ACCOUNT_CUSTOM_KEYS_MAX);
        });

        it('should hold the bound for concurrent writers', async () => {
            await fill(ACCOUNT_CUSTOM_KEYS_MAX - 1);

            // a connection per writer: opening one would stagger them
            await Promise.all(Array.from({ length: 6 }, () => dataSource.query('SELECT 1')));

            const results = await Promise.allSettled(Array.from({ length: 6 }, (_, i) => add(`concurrent${i}`, i)));
            const refused = results.filter((result) => result.status === 'rejected');

            expect(await count()).toBe(ACCOUNT_CUSTOM_KEYS_MAX);
            expect(refused).toHaveLength(5);

            for (const result of refused) {
                expect(isEntityValidationError(result.reason)).toBe(true);
            }
        });

        it('should lock the parent of an update that leaves it out', async () => {
            const { id } = await add('level', 3);

            await attributes.transaction(async (tx) => {
                await tx.save(tx.create({ id, value: 4 }));

                expect(await isRowLocked(dataSource, AccountEntity, accountId)).toBe(true);
            });
        });

        it('should write in the transaction that is open, on the repository it hands out', async () => {
            await expect(attributes.transaction(async (tx) => {
                expect(tx).toBeInstanceOf(AccountAttributeRepository);

                const { id } = await tx.save(tx.create({
                    accountId,
                    name: 'level',
                    value: 3,
                }));

                expect((await tx.findOneById(id))?.value).toBe(3);
                expect(await count()).toBe(0);

                throw new Error('rollback');
            })).rejects.toThrow('rollback');

            expect(await count()).toBe(0);
        });
    });
});
