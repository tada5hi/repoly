/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

/* eslint-disable max-classes-per-file */

import { EntityConflictError } from 'repoly';
import type {
    DataSource,
    EntityManager,
    EntitySubscriberInterface,
    RemoveEvent,
} from 'typeorm';
import { Repository, EntityManager as TypeormEntityManager } from 'typeorm';
import { isRowLockSupported } from 'typeorm-extension';
import {
    afterEach,
    beforeEach,
    describe,
    expect,
    it,
} from 'vitest';
import { TypeormEntityRepository } from '../../src';
import { bindRepository } from '../../src/repository/helpers';
import { readAttributeValues } from '../attribute';
import { AccountEntity } from '../data/account';
import { AccountAttributeEntity } from '../data/account-attribute';
import { AccountAttributeRepository } from '../data/account-attribute-repository';
import { AccountRepository } from '../data/account-repository';
import { CounterEntity } from '../data/counter';
import { GroupEntity } from '../data/group';
import { TokenEntity } from '../data/token';
import { UserEntity } from '../data/user';
import { UserRepository } from '../data/user-repository';
import { createTestDataSource, databaseType } from '../data-source';

/** Refuses the removal of one user, as a foreign key or a trigger would. */
class RefusingSubscriber implements EntitySubscriberInterface<UserEntity> {
    listenTo() {
        return UserEntity;
    }

    beforeRemove(event: RemoveEvent<UserEntity>): void {
        if (event.entity?.name === 'refused') {
            throw new Error('The removal is refused.');
        }
    }
}

/** Removes the tokens of a user before the user. */
class DependentRepository extends TypeormEntityRepository<UserEntity> {
    constructor(repository: Repository<UserEntity>) {
        super(repository, {
            alias: 'user',
            target: UserEntity,
            entity: 'user',
        });
    }

    protected override async beforeRemove(entity: UserEntity, manager: EntityManager): Promise<void> {
        await manager.getRepository(TokenEntity).delete({ userId: entity.id });
    }
}

class CounterRepository extends TypeormEntityRepository<CounterEntity> {
    constructor(repository: Repository<CounterEntity>) {
        super(repository, {
            alias: 'counter',
            target: CounterEntity,
            entity: 'counter',
        });
    }
}

/** A typeorm repository `EntityManager.withRepository` can not rebuild. */
class UserTypeormRepository extends Repository<UserEntity> {
    constructor(manager: EntityManager) {
        super(UserEntity, manager);
    }
}

class AccountTypeormRepository extends Repository<AccountEntity> {
    constructor(manager: EntityManager) {
        super(AccountEntity, manager);
    }
}

describe('repository/module: writes of several statements', () => {
    let dataSource: DataSource;
    let users: DependentRepository;
    let accounts: AccountRepository;

    const store = async (name: string) => {
        const user = await users.insert(users.create({ name }));

        await dataSource.getRepository(TokenEntity).insert({ name, userId: user.id });

        return user;
    };
    const names = async () => (await users.findManyBy({})).map(({ name }) => name).sort();
    const tokens = async () => (await dataSource.getRepository(TokenEntity).find()).map(({ name }) => name).sort();

    beforeEach(async () => {
        dataSource = await createTestDataSource([
            AccountEntity,
            AccountAttributeEntity,
            CounterEntity,
            GroupEntity,
            TokenEntity,
            UserEntity,
        ]);
        dataSource.subscribers.push(new RefusingSubscriber());
        users = new DependentRepository(dataSource.getRepository(UserEntity));
        accounts = new AccountRepository(dataSource.getRepository(AccountEntity));
    });

    afterEach(async () => {
        await dataSource.destroy();
    });

    describe('remove', () => {
        it('should keep what beforeRemove removed when the row is refused', async () => {
            const user = await store('refused');
            const { id } = user;

            await expect(users.remove(user)).rejects.toThrow('The removal is refused.');

            expect(user.id).toBe(id);
            expect(await names()).toEqual(['refused']);
            expect(await tokens()).toEqual(['refused']);
        });

        it('should remove the row with what beforeRemove removes', async () => {
            await users.remove(await store('a'));

            expect(await names()).toEqual([]);
            expect(await tokens()).toEqual([]);
        });

        it('should run the hook on an instance bound to its transaction', async () => {
            class OwnRepository extends UserRepository {
                protected override async beforeRemove(entity: UserEntity): Promise<void> {
                    await this.repository.manager.getRepository(TokenEntity).delete({ userId: entity.id });
                }
            }

            const user = await store('refused');

            await expect(new OwnRepository(dataSource.getRepository(UserEntity)).remove(user)).rejects.toThrow('The removal is refused.');

            expect(await tokens()).toEqual(['refused']);
        });

        it('should run in parallel', async () => {
            const entities = [await store('a'), await store('b'), await store('c'), await store('d')];

            await Promise.all([
                ...entities.map((entity) => users.remove(entity)),
                users.save(users.create({ name: 'new' })),
                accounts.saveMany([accounts.create({ name: 'x', locale: 'de' }), accounts.create({ name: 'y', locale: 'fr' })]),
            ]);

            expect(await names()).toEqual(['new']);
            expect(await tokens()).toEqual([]);
            expect(await dataSource.getRepository(AccountAttributeEntity).count()).toBe(2);
        });

        it('should join an open transaction', async () => {
            const user = await store('a');

            await users.transaction((tx) => tx.remove(user));

            expect(await tokens()).toEqual([]);
        });

        it('should need no rebuilt repository without a hook', async () => {
            const repository = new AccountRepository(new AccountTypeormRepository(dataSource.manager), { attributes: undefined });
            const account = await repository.insert(repository.create({ name: 'a' }));

            await repository.remove(account);

            expect(await repository.findManyBy({})).toEqual([]);
        });
    });

    describe('removeMany', () => {
        it.each([undefined, 1])('should remove none when one is refused (chunk size %s)', async (chunkSize) => {
            const entities = [await store('a'), await store('refused')];
            const ids = entities.map(({ id }) => id);

            await expect(users.removeMany(entities, { chunkSize })).rejects.toThrow('The removal is refused.');

            expect(entities.map(({ id }) => id)).toEqual(ids);
            expect(await names()).toEqual(['a', 'refused']);
            expect(await tokens()).toEqual(['a', 'refused']);
        });

        it('should run beforeRemove for every entity', async () => {
            await users.removeMany([await store('a'), await store('b')]);

            expect(await names()).toEqual([]);
            expect(await tokens()).toEqual([]);
        });

        it('should serve the custom rows only of an attribute repository', async () => {
            const { id: accountId } = await accounts.insert(accounts.create({
                name: 'a',
                locale: 'de',
                attributes: {
                    b: 1, 
                    c: 2, 
                    d: 3, 
                },
            }));
            const attributes = new AccountAttributeRepository(dataSource.getRepository(AccountAttributeEntity));
            const rows = await dataSource.getRepository(AccountAttributeEntity).findBy({ accountId });

            // the databases with a uuid type or collation ignore its case
            const removed = rows
                .filter(({ name }) => name !== 'd')
                .map((row) => (isRowLockSupported(databaseType) ? attributes.create({ ...row, id: row.id.toUpperCase() }) : row));

            await attributes.removeMany(removed, { chunkSize: 1 });

            expect(await readAttributeValues(dataSource, accountId)).toEqual({ d: '3', locale: 'de' });
        });
    });

    describe('saveMany', () => {
        it('should leave no generated key on the entities of a refused write', async () => {
            const counters = new CounterRepository(dataSource.getRepository(CounterEntity));
            const entities = Array.from({ length: 501 }, (_, i) => counters.create({ name: `n${i}` }));

            entities[500]!.name = null as unknown as string;

            await expect(counters.saveMany(entities)).rejects.toThrow();
            expect(entities[0]!.no).toBeUndefined();

            // may take a key of the discarded rows
            const other = await counters.insert(counters.create({ name: 'other' }));

            entities[500]!.name = 'n500';
            await counters.saveMany(entities);

            expect((await counters.findOneBy({ no: other.no }))?.name).toBe('other');
            expect(await counters.findManyBy({})).toHaveLength(502);
        });

        it('should leave no null on the entities of a refused write', async () => {
            const stored = await users.saveMany(Array.from({ length: 501 }, (_, i) => users.create({ name: `n${i}`, tenantId: 't' })));

            await users.insert(users.create({ name: 'taken', tenantId: 't' }));

            const entities = stored.map(({ id }, i) => users.create({ id, name: `m${i}` }));

            entities[500]!.name = 'taken';

            await expect(users.saveMany(entities)).rejects.toBeInstanceOf(EntityConflictError);
            expect(entities[0]!.tenantId).toBeUndefined();

            entities[500]!.name = 'free';
            await users.saveMany(entities);

            expect(await users.findManyBy({ tenantId: null })).toEqual([]);
        });

        it('should start the subscriber hooks of one chunk before it is written', async () => {
            const events: string[] = [];

            dataSource.subscribers.push({
                listenTo: () => UserEntity,
                beforeInsert: () => {
                    events.push('hook'); 
                },
            });
            dataSource.logger = {
                logQuery: (statement: string) => {
                    if (/^insert/i.test(statement)) {
                        events.push('insert');
                    }
                },
            } as unknown as DataSource['logger'];

            await users.saveMany(['a', 'b', 'c'].map((name) => users.create({ name })), { chunkSize: 2 });

            expect(events.indexOf('insert')).toBe(2);
            expect(events.filter((event) => event === 'hook')).toHaveLength(3);
        });

        it.each([undefined, 100_000])('should store more rows than one statement can bind (chunk size %s)', async (chunkSize) => {
            const count = 17_000;

            await users.saveMany(Array.from({ length: count }, (_, i) => users.create({ name: `n${i}` })), { chunkSize });

            expect(await dataSource.getRepository(UserEntity).count()).toBe(count);

            const stored = await users.findManyBy({});

            stored.forEach((user) => {
                user.status = 'left'; 
            });
            await users.saveMany(stored, { chunkSize });
            expect(await dataSource.getRepository(UserEntity).countBy({ status: 'left' })).toBe(count);

            await users.removeMany(stored.slice(0, 2_000), { chunkSize });
            expect(await dataSource.getRepository(UserEntity).count()).toBe(count - 2_000);
        }, 60_000);
    });

    describe('removeMany of ids that differ in case', () => {
        it.skipIf(isRowLockSupported(databaseType))('should keep an internal row next to a custom one', async () => {
            const { id: accountId } = await accounts.insert(accounts.create({ name: 'a', locale: 'de' }));
            const attributes = new AccountAttributeRepository(dataSource.getRepository(AccountAttributeEntity));
            const [internal] = await dataSource.getRepository(AccountAttributeEntity).findBy({ accountId });
            const custom = await attributes.insert(attributes.create({
                id: internal!.id.toUpperCase(),
                accountId,
                name: 'b',
                value: 1,
            }));

            expect(custom.id).not.toBe(internal!.id);
            await attributes.removeMany([internal!, custom]);

            expect(await readAttributeValues(dataSource, accountId)).toEqual({ locale: 'de' });
        });
    });

    describe('saveMany with an attribute store', () => {
        it('should store the same changes when a refused write is repeated', async () => {
            await accounts.insert(accounts.create({ name: 'taken' }));

            const { id } = await accounts.insert(accounts.create({
                name: 'a', 
                locale: 'de', 
                attributes: { b: 1, c: 2 }, 
            }));
            const entities = [
                accounts.create({
                    id, 
                    name: 'a', 
                    locale: null, 
                    attributes: { b: null }, 
                }),
                accounts.create({ name: 'taken' }),
            ];

            await expect(accounts.saveMany(entities)).rejects.toBeInstanceOf(EntityConflictError);

            entities[1]!.name = 'free';
            await accounts.saveMany(entities);

            expect(await readAttributeValues(dataSource, id)).toEqual({ c: '2' });
        });

        it('should repeat a refused write of an attribute repository', async () => {
            const { id: accountId } = await accounts.insert(accounts.create({ name: 'a', attributes: { taken: 1 } }));
            const attributes = new AccountAttributeRepository(dataSource.getRepository(AccountAttributeEntity));
            const entities = ['x', 'taken'].map((name) => attributes.create({
                accountId, 
                name, 
                value: 2, 
            }));

            await expect(attributes.saveMany(entities)).rejects.toBeInstanceOf(EntityConflictError);

            entities[1]!.name = 'free';
            await attributes.saveMany(entities);

            expect(await readAttributeValues(dataSource, accountId)).toEqual({
                free: '2', 
                taken: '1', 
                x: '2', 
            });
        });

        it('should write the attributes of every entity', async () => {
            const [a, b] = await accounts.saveMany([
                accounts.create({ name: 'a', locale: 'de' }),
                accounts.create({ name: 'b', attributes: { c: 1 } }),
            ]);

            expect(await readAttributeValues(dataSource, a!.id)).toEqual({ locale: 'de' });
            expect(await readAttributeValues(dataSource, b!.id)).toEqual({ c: '1' });
        });

        it('should store none when one is refused', async () => {
            await accounts.insert(accounts.create({ name: 'taken' }));

            await expect(accounts.saveMany([
                accounts.create({ name: 'a', locale: 'de' }),
                accounts.create({ name: 'taken', locale: 'fr' }),
            ])).rejects.toBeInstanceOf(EntityConflictError);

            expect((await accounts.findManyBy({})).map(({ name }) => name)).toEqual(['taken']);
            expect(await dataSource.getRepository(AccountAttributeEntity).count()).toBe(0);
        });
    });

    describe('saveMany with an override of saveRow', () => {
        it('should run it for every entity', async () => {
            class RenamingRepository extends UserRepository {
                protected override async saveRow(entity: UserEntity): Promise<UserEntity> {
                    entity.name = `${entity.name}!`;

                    return super.saveRow(entity);
                }
            }

            const repository = new RenamingRepository(dataSource.getRepository(UserEntity));

            await repository.saveMany([repository.create({ name: 'a' }), repository.create({ name: 'b' })]);

            expect(await names()).toEqual(['a!', 'b!']);
        });
    });

    describe('a typeorm repository that can not be rebuilt', () => {
        const bound = async (fn: (manager: EntityManager) => Promise<void>) => {
            const queryRunner = dataSource.createQueryRunner();

            try {
                await fn(new TypeormEntityManager(dataSource, queryRunner));
            } finally {
                await queryRunner.release();
            }
        };

        it('should be named by a removal with a hook', async () => {
            const user = await store('a');
            const repository = new DependentRepository(new UserTypeormRepository(dataSource.manager));

            await expect(repository.remove(user)).rejects.toThrow(/UserTypeormRepository.*\(target, manager, queryRunner\)/);
            await expect(repository.remove(user)).rejects.toThrow(TypeError);
            expect(await tokens()).toEqual(['a']);
        });

        it('should be named by bindRepository, on every database', async () => {
            const repository = new UserTypeormRepository(dataSource.manager);

            expect(bindRepository(dataSource.manager, repository)).toBe(repository);

            await bound(async (manager) => {
                expect(bindRepository(manager, dataSource.getRepository(UserEntity)).manager).toBe(manager);
                expect(() => bindRepository(manager, repository))
                    .toThrow(/UserTypeormRepository.*\(target, manager, queryRunner\)/);
                expect(() => bindRepository(manager, repository)).toThrow(TypeError);
            });
        });

        it.skipIf(!isRowLockSupported(databaseType))('should be named by a save through an attribute store and a transaction', async () => {
            const repository = new AccountRepository(new AccountTypeormRepository(dataSource.manager));

            await expect(repository.save(repository.create({ name: 'a', locale: 'de' })))
                .rejects.toThrow(/AccountTypeormRepository.*\(target, manager, queryRunner\)/);
            await expect(repository.transaction(async () => {}))
                .rejects.toThrow(/AccountRepository.*withManager.*AccountTypeormRepository/);
        });
    });
});
