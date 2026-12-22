/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import { randomUUID } from 'node:crypto';
import { isEntityConflictError, isEntityValidationError } from '@repoly/core';
import type { DataSource, EntitySubscriberInterface, InsertEvent } from 'typeorm';
import { isRowLockSupported } from 'typeorm-extension';
import {
    afterEach,
    beforeEach,
    describe,
    expect,
    it,
} from 'vitest';
import { lockAttributeParent } from '../../../src';
import { readAttributeValues } from '../../attribute';
import { AccountEntity } from '../../data/account';
import { AccountAttributeEntity } from '../../data/account-attribute';
import { ACCOUNT_ATTRIBUTE_STORE, ACCOUNT_CUSTOM_KEYS_MAX, AccountRepository } from '../../data/account-repository';
import { GroupEntity } from '../../data/group';
import { GroupAttributeEntity } from '../../data/group-attribute';
import type { Group } from '../../data/group-repository';
import { GROUP_CUSTOM_KEYS_MAX, GroupRepository } from '../../data/group-repository';
import { createTestDataSource, databaseType } from '../../data-source';
import { isRowLocked, waitForBlockedStatement } from '../../lock';

/** Refuses the attribute row of one value, as a database would a row it can not hold. */
class RefusingSubscriber implements EntitySubscriberInterface<AccountAttributeEntity> {
    listenTo() {
        return AccountAttributeEntity;
    }

    beforeInsert(event: InsertEvent<AccountAttributeEntity>): void {
        if (event.entity.value === 'refused') {
            throw new Error('The row is refused.');
        }
    }
}

describe.skipIf(!isRowLockSupported(databaseType))('attribute/save: transaction', () => {
    let dataSource: DataSource;
    let accounts: AccountRepository;
    let groups: GroupRepository;

    const store = (data: Partial<AccountEntity> = {}) => accounts.insert(accounts.create({
        name: 'foo',
        tenantId: 'a',
        ...data,
    }));

    const fill = (count: number) => Object.fromEntries(Array.from({ length: count }, (_, i) => [`k${i}`, i]));
    const values = (id: string, kind?: 'internal' | 'custom') => readAttributeValues(dataSource, id, kind);
    const load = async (id: string) => (await accounts.findOneBy({ id }))!;

    beforeEach(async () => {
        dataSource = await createTestDataSource([
            AccountEntity,
            AccountAttributeEntity,
            GroupEntity,
            GroupAttributeEntity,
        ]);
        dataSource.subscribers.push(new RefusingSubscriber());
        accounts = new AccountRepository(dataSource.getRepository(AccountEntity));
        groups = new GroupRepository(dataSource.getRepository<Group>(GroupEntity));

        // a connection per concurrent writer: opening one would stagger them
        await Promise.all(Array.from({ length: 6 }, () => dataSource.query('SELECT 1')));
    });

    afterEach(async () => {
        await dataSource.destroy();
    });

    describe('atomicity', () => {
        it('should store no attribute row when the write of the parent fails', async () => {
            await store({ name: 'taken' });

            const { id } = await store({ locale: 'de', attributes: { a: 1 } });

            await expect(accounts.save(accounts.merge(await load(id), {
                name: 'taken',
                locale: 'fr',
                attributes: { a: 2, b: 3 },
            }))).rejects.toSatisfy(isEntityConflictError);

            expect(await values(id)).toEqual({ locale: 'de', a: '1' });

            await expect(accounts.insert(accounts.create({ name: 'taken', locale: 'de' })))
                .rejects.toSatisfy(isEntityConflictError);

            expect(await dataSource.getRepository(AccountAttributeEntity).count()).toBe(2);
        });

        it('should not store a new parent whose attribute rows are refused', async () => {
            await expect(accounts.insert(accounts.create({
                name: 'foo', 
                locale: 'de', 
                theme: 'refused', 
            })))
                .rejects.toThrow('The row is refused.');
            await expect(accounts.save(accounts.create({ name: 'foo', attributes: fill(ACCOUNT_CUSTOM_KEYS_MAX + 1) })))
                .rejects.toSatisfy(isEntityValidationError);

            expect(await accounts.findManyBy({})).toEqual([]);
            expect(await dataSource.getRepository(AccountAttributeEntity).count()).toBe(0);
        });

        it('should not update a parent whose attribute rows are refused', async () => {
            const { id, updatedAt } = await store({ locale: 'de', attributes: { a: 1 } });

            await expect(accounts.save(accounts.merge(await load(id), {
                name: 'renamed',
                locale: 'fr',
                theme: 'refused',
                attributes: { a: null, b: 2 },
            }))).rejects.toThrow('The row is refused.');

            const entity = await accounts.findOneById(id);

            expect(entity).toMatchObject({
                name: 'foo',
                locale: 'de',
                attributes: { a: 1 },
                updatedAt,
            });
            expect(entity).not.toHaveProperty('theme');
        });
    });

    describe('open transaction', () => {
        it('should join it and store nothing before it commits', async () => {
            const other = await store({ name: 'other', locale: 'de' });
            let id: string | undefined;

            await accounts.transaction(async (tx) => {
                ({ id } = await tx.insert(tx.create({
                    name: 'foo', 
                    locale: 'de', 
                    attributes: { a: 1 }, 
                })));

                await tx.save(tx.merge(await tx.findOneBy({ id: other.id }) as AccountEntity, { locale: 'fr' }));

                expect((await tx.findOneById(id))?.attributes).toEqual({ a: 1 });

                // another connection sees nothing of it
                expect(await accounts.findOneById(id)).toBeNull();
                expect(await values(id)).toEqual({});
                expect(await values(other.id)).toEqual({ locale: 'de' });
            });

            expect(await values(id!)).toEqual({ locale: 'de', a: '1' });
            expect(await values(other.id)).toEqual({ locale: 'fr' });
        });

        it('should discard the parent and its attribute rows with the rollback', async () => {
            const other = await store({ name: 'other', locale: 'de' });

            await expect(accounts.transaction(async (tx) => {
                await tx.insert(tx.create({
                    name: 'foo', 
                    locale: 'de', 
                    attributes: { a: 1 }, 
                }));
                await tx.save(tx.merge(await tx.findOneBy({ id: other.id }) as AccountEntity, {
                    name: 'renamed',
                    locale: null,
                    attributes: { b: 2 },
                }));

                throw new Error('rollback');
            })).rejects.toThrow('rollback');

            expect((await accounts.findManyBy({})).map((entity) => entity.name)).toEqual(['other']);
            expect(await values(other.id)).toEqual({ locale: 'de' });
            expect(await dataSource.getRepository(AccountAttributeEntity).count()).toBe(1);
        });

        it('should go on after a refused write in a nested transaction that does not join', async () => {
            const { id } = await store({ locale: 'de' });

            await accounts.transaction(async (tx) => {
                await tx.save(tx.merge(await tx.findOneBy({ id }) as AccountEntity, { attributes: { a: 1 } }));

                await expect(tx.transaction(
                    (nested) => nested.insert(nested.create({ name: 'foo', locale: 'fr' })),
                    { join: false },
                )).rejects.toSatisfy(isEntityConflictError);

                await tx.save(tx.merge(await tx.findOneBy({ id }) as AccountEntity, { theme: 'dark' }));
            });

            expect(await values(id)).toEqual({
                locale: 'de',
                theme: 'dark',
                a: '1',
            });
        });
    });

    describe('capacity', () => {
        it('should lock the parent row of a write alone', async () => {
            const { id } = await store();
            const other = await store({ name: 'other' });

            await dataSource.transaction(async (manager) => {
                await lockAttributeParent(manager, ACCOUNT_ATTRIBUTE_STORE, id);

                expect(await isRowLocked(dataSource, AccountEntity, id)).toBe(true);
                expect(await isRowLocked(dataSource, AccountEntity, other.id)).toBe(false);
            });

            expect(await isRowLocked(dataSource, AccountEntity, id)).toBe(false);
        });

        // the write of a group updates no row of the group: only the lock makes the second writer wait
        it('should make a second writer wait for the first and count what it stored', async () => {
            const { id } = await groups.insert(groups.create({ name: 'staff', attributes: fill(GROUP_CUSTOM_KEYS_MAX - 1) }));
            const add = (repository: GroupRepository, name: string) => (
                repository.save(repository.create({ id, attributes: { [name]: 1 } }))
            );
            let second: Promise<PromiseSettledResult<Group>[]> | undefined;

            await groups.transaction(async (tx) => {
                await add(tx, 'first');

                second = Promise.allSettled([add(groups, 'second')]);

                await waitForBlockedStatement(dataSource);
            });

            const [result] = await second!;

            expect(result?.status).toBe('rejected');
            expect(isEntityValidationError((result as PromiseRejectedResult).reason)).toBe(true);
            expect(await dataSource.getRepository(GroupAttributeEntity).countBy({ groupId: id })).toBe(GROUP_CUSTOM_KEYS_MAX);
        });

        it('should hold the bound for concurrent writers of a parent without an update date', async () => {
            const { id } = await groups.insert(groups.create({ name: 'staff', attributes: fill(GROUP_CUSTOM_KEYS_MAX - 1) }));

            const results = await Promise.allSettled(Array.from({ length: 6 }, (_, i) => (
                groups.save(groups.create({ id, attributes: { [`concurrent${i}`]: i } }))
            )));

            expect(await dataSource.getRepository(GroupAttributeEntity).countBy({ groupId: id })).toBe(GROUP_CUSTOM_KEYS_MAX);
            expect(results.filter((result) => result.status === 'fulfilled')).toHaveLength(1);
        });

        it('should hold the bound for concurrent writers of one parent', async () => {
            const { id } = await store({ attributes: fill(ACCOUNT_CUSTOM_KEYS_MAX - 1) });

            const results = await Promise.allSettled(Array.from({ length: 6 }, async (_, i) => (
                accounts.save(accounts.merge(await load(id), { attributes: { [`concurrent${i}`]: i } }))
            )));
            const refused = results.filter((result) => result.status === 'rejected');

            expect(Object.keys(await values(id, 'custom'))).toHaveLength(ACCOUNT_CUSTOM_KEYS_MAX);
            expect(refused).toHaveLength(5);

            for (const result of refused) {
                expect(isEntityValidationError(result.reason)).toBe(true);
            }
        });

        it('should hold the bound for concurrent writers adding several keys', async () => {
            const { id } = await store({ attributes: fill(ACCOUNT_CUSTOM_KEYS_MAX - 2) });

            const results = await Promise.allSettled(Array.from({ length: 4 }, async (_, i) => (
                accounts.save(accounts.merge(await load(id), { attributes: { [`a${i}`]: i, [`b${i}`]: i } }))
            )));

            expect(Object.keys(await values(id, 'custom'))).toHaveLength(ACCOUNT_CUSTOM_KEYS_MAX);
            expect(results.filter((result) => result.status === 'fulfilled')).toHaveLength(1);
        });

        // a lock on the row of an id that is not stored is a gap lock on mysql, which concurrent inserts deadlock on
        it('should insert entities with ids of their own and attributes side by side', async () => {
            const results = await Promise.allSettled(Array.from({ length: 6 }, (_, i) => accounts.insert(accounts.create({
                id: randomUUID(),
                name: `own${i}`,
                locale: 'de',
                attributes: { a: i },
            }))));

            expect(results.map((result) => result.status)).toEqual(Array.from({ length: 6 }, () => 'fulfilled'));
            expect(await dataSource.getRepository(AccountAttributeEntity).count()).toBe(12);
        });

        it('should lock no row for the insert of an entity with an id of its own', async () => {
            const { id } = await store();

            await accounts.transaction(async (tx) => {
                await expect(tx.transaction((nested) => nested.insert(nested.create({
                    id,
                    name: 'bar',
                    attributes: { a: 1 },
                })), { join: false })).rejects.toSatisfy(isEntityConflictError);

                expect(await isRowLocked(dataSource, AccountEntity, id)).toBe(false);
            });
        });

        it('should not make the writers of different parents wait for each other', async () => {
            const first = await store({ name: 'first' });
            const second = await store({ name: 'second' });

            await accounts.transaction(async (tx) => {
                await tx.save(tx.merge(await tx.findOneBy({ id: first.id }) as AccountEntity, { attributes: { a: 1 } }));

                // would wait for the commit of the outer one
                await accounts.save(accounts.merge(await load(second.id), { attributes: { a: 1 } }));
            });

            expect(await values(second.id)).toEqual({ a: '1' });
        });
    });
});
