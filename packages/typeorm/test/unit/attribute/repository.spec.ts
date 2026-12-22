/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import { randomUUID } from 'node:crypto';
import { defineQuery } from '@rapiq/core';
import type { AttributeValue } from '@repoly/core';
import { isEntityConflictError, isEntityNotFoundError, isEntityValidationError } from '@repoly/core';
import type { DataSource } from 'typeorm';
import { isRowLockSupported } from 'typeorm-extension';
import {
    afterEach,
    beforeEach,
    describe,
    expect,
    it,
} from 'vitest';
import { hashAttributeValue } from '../../../src';
import { readAttributeRows } from '../../attribute';
import { AccountEntity } from '../../data/account';
import { AccountAttributeEntity } from '../../data/account-attribute';
import { AccountAttributeRepository } from '../../data/account-attribute-repository';
import { ACCOUNT_CUSTOM_KEYS_MAX, AccountRepository } from '../../data/account-repository';
import { createTestDataSource, databaseType } from '../../data-source';
import { waitForBlockedStatement } from '../../lock';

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
        await dataSource.destroy();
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

        it('should answer no lookup by name', async () => {
            await add('level', 3);

            expect(await attributes.findOneByName('level')).toBeNull();
        });
    });

    describe('writes', () => {
        it.each(['save', 'insert'] as const)('should store the encoded form of a row and answer the decoded one (%s)', async (method) => {
            const value = { a: [1, 'B'] };
            const entity = attributes.create({
                accountId,
                name: 'key',
                value,
                kind: 'internal',
            });

            const saved = await attributes[method](entity);

            expect(saved).toBe(entity);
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
