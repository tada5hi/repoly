/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

/* eslint-disable max-classes-per-file */

import { randomUUID } from 'node:crypto';
import type { ICondition } from '@rapiq/core';
import {
    and,
    elemMatch,
    eq,
    gt,
    inArray,
    ne,
    not,
    or,
    startsWith,
} from '@rapiq/core';
import type { DataSource, FindOneOptions, Repository } from 'typeorm';
import { EntityPropertyNotFoundError } from 'typeorm';
import { isRowLockSupported } from 'typeorm-extension';
import {
    afterEach,
    beforeEach,
    describe,
    expect,
    it,
} from 'vitest';
import { TypeormEntityRepository } from '../../src';
import { AccountEntity } from '../data/account';
import { AccountAttributeEntity } from '../data/account-attribute';
import { AccountRepository } from '../data/account-repository';
import { GroupEntity } from '../data/group';
import { LabelEntity } from '../data/label';
import { MemberEntity } from '../data/member';
import { TokenEntity } from '../data/token';
import { UserEntity } from '../data/user';
import { UserRepository } from '../data/user-repository';
import { createTestDataSource, databaseType } from '../data-source';

class MemberRepository extends TypeormEntityRepository<MemberEntity> {
    constructor(repository: Repository<MemberEntity>) {
        super(repository, {
            alias: 'member', 
            target: MemberEntity, 
            entity: 'member', 
        });
    }

    statement(where: ICondition, options?: FindOneOptions<MemberEntity>): string | undefined {
        return this.createFiltersQueryBuilder(where, options)?.getQuery();
    }
}

class LabelRepository extends TypeormEntityRepository<LabelEntity> {
    constructor(repository: Repository<LabelEntity>) {
        super(repository, {
            alias: 'label', 
            target: LabelEntity, 
            entity: 'label', 
        });
    }
}

describe('filters', () => {
    let dataSource: DataSource;
    let users: UserRepository;
    let a: UserEntity;
    let b: UserEntity;

    const names = (entities: { name: string }[]) => entities.map((entity) => entity.name).sort();

    beforeEach(async () => {
        dataSource = await createTestDataSource([
            AccountEntity,
            AccountAttributeEntity,
            GroupEntity,
            LabelEntity,
            MemberEntity,
            TokenEntity,
            UserEntity,
        ]);
        users = new UserRepository(dataSource.getRepository(UserEntity));

        const groups = dataSource.getRepository(GroupEntity);
        const tokens = dataSource.getRepository(TokenEntity);
        const group = await groups.save(groups.create({ name: 'admins' }));

        a = await users.insert(users.create({ name: 'a', groupId: group.id }));
        b = await users.insert(users.create({ name: 'b', status: 'inactive' }));

        await tokens.save([tokens.create({ name: 'x', user: a }), tokens.create({ name: 'y', user: a })]);
    });

    afterEach(async () => {
        if (dataSource.isInitialized) {
            await dataSource.destroy();
        }
    });

    it('should not narrow by restrictQuery and not extend', async () => {
        const row = await users.findOneBy(eq('name', 'b'));

        expect(row).toMatchObject({ id: b.id, status: 'inactive' });
        expect(row?.extended).toBeUndefined();
        expect((await users.findManyBy(or(eq('name', 'a'), eq('name', 'b')))).map((el) => el.extended))
            .toEqual([undefined, undefined]);
        expect(names((await users.findMany()).data)).toEqual(['a']);
    });

    it('should filter by a relation without loading it', async () => {
        const [row] = await users.findManyBy({ group: { name: 'admins' } });

        expect(row?.id).toBe(a.id);
        expect(row?.group).toBeUndefined();
        expect((await users.findOneBy({ 'group.name': 'admins' }))?.id).toBe(a.id);
        expect((await users.findOneBy(eq('tokens.name', 'y')))?.id).toBe(a.id);
        // one row per entity, however many rows of the relation match
        expect(await users.findManyBy(ne('tokens.id', null))).toHaveLength(1);
        // the key of the relation is a column of the entity
        expect(names(await users.findManyBy(eq('group', null)))).toEqual(['b']);
    });

    it.runIf(isRowLockSupported(databaseType))('should refuse a relation in a locking read, before any query', async () => {
        const locked = new UserRepository(dataSource.getRepository(UserEntity), { lock: 'write' });

        await dataSource.destroy();

        for (const where of [
            eq('group.name', 'admins'),
            or(eq('name', 'a'), not(eq('tokens.id', a.id))),
            elemMatch('group', eq('name', 'admins')),
        ]) {
            await expect(locked.findOneBy(where)).rejects.toThrow(TypeError);
            await expect(locked.findOneBy(where)).rejects.toThrow(/needs a join, which a locking read and a removal can not take/);
        }
    });

    it('should answer no builder for an id no row can have', () => {
        const members = new MemberRepository(dataSource.getRepository(MemberEntity));

        expect(members.statement(eq('id', 'foo'))).toBeUndefined();
    });

    it.runIf(isRowLockSupported(databaseType))('should read one table with a lock, also with an eager relation', () => {
        const members = new MemberRepository(dataSource.getRepository(MemberEntity));
        const where = and(or(eq('name', 'a'), eq('group', null)), ne('name', 'b'));

        expect(members.statement(where)).toMatch(/JOIN/);
        expect(members.statement(where, { lock: { mode: 'pessimistic_write' }, relationLoadStrategy: 'query' }))
            .not.toMatch(/JOIN|GROUP BY|EXISTS/i);
    });

    it('should refuse a field that is no column, a key of the attribute store included', async () => {
        const accounts = new AccountRepository(dataSource.getRepository(AccountEntity));

        await expect(users.findOneBy(eq('missing', 'a'))).rejects.toThrow(EntityPropertyNotFoundError);
        await expect(users.findManyBy(eq('group.missing', 'a'))).rejects.toThrow(EntityPropertyNotFoundError);
        await expect(accounts.findManyBy({ locale: 'de' })).rejects.toThrow(EntityPropertyNotFoundError);
        await expect(accounts.findManyBy({ 'attributes.level': 1 })).rejects.toThrow(EntityPropertyNotFoundError);
    });

    it('should filter by a column of an embedded object', async () => {
        const accounts = new AccountRepository(dataSource.getRepository(AccountEntity));

        await accounts.insert(accounts.create({ name: 'a', contact: { email: 'x' } }));
        await accounts.insert(accounts.create({ name: 'b', contact: { email: 'y' } }));

        expect(names(await accounts.findManyBy(eq('contact.email', 'x')))).toEqual(['a']);
        expect(names(await accounts.findManyBy({ contact: { email: 'y' } }))).toEqual(['b']);
    });

    it('should compare with the stored form of a transformed column', async () => {
        const labels = new LabelRepository(dataSource.getRepository(LabelEntity));
        const row = await labels.insert(labels.create({ text: 'a' }));
        const open = await labels.insert(labels.create({ text: null }));

        expect(await labels.findManyBy({ text: 'a' })).toEqual([row]);
        expect(await labels.findManyBy({ text: ['a', 'b'] })).toEqual([row]);
        expect(await labels.findManyBy(ne('text', 'a'))).toEqual([open]);
        expect(await labels.findManyBy({ text: null })).toEqual([open]);
    });

    it('should compare text by the collation of the column', async () => {
        // the default one of mysql ignores the case
        const expected = databaseType === 'mysql' ? ['a'] : [];

        expect(names(await users.findManyBy({ name: 'A' }))).toEqual(expected);
        expect(names(await users.findManyBy({ name: ['A'] }))).toEqual(expected);
        expect(names(await users.findManyBy(startsWith('name', 'a')))).toEqual(['a']);
    });

    it('should compare with a date', async () => {
        const row = await users.findOneBy({ id: a.id });
        const createdAt = new Date('2024-07-01T12:00:00.123Z');

        // as the driver wrote it, in the time zone of the process: the scripts of
        // postgres and mysql set one that is not UTC, where the two would agree
        await users.save(users.merge(row!, { createdAt: new Date('2024-07-01T12:00:00.000Z') }));

        expect(names(await users.findManyBy({ createdAt: new Date('2024-07-01T12:00:00.000Z') }))).toEqual(['a']);
        expect(names(await users.findManyBy({ createdAt: [createdAt, new Date('2024-07-01T12:00:00.000Z')] }))).toEqual(['a']);
        expect(names(await users.findManyBy({ createdAt: { $lt: createdAt } }))).toEqual(['a']);
        expect(names(await users.findManyBy(gt('createdAt', createdAt)))).toEqual(['b']);
    });

    it('should compare an own id as it is stored', async () => {
        const id = randomUUID().toUpperCase();

        await users.insert(users.create({ id, name: 'c' }));

        expect((await users.findOneById(id))?.name).toBe('c');
        expect((await users.findManyBy({ id: [id] })).map((el) => el.name)).toEqual(['c']);
    });

    it('should refuse a malformed uuid below an OR or a NOT before the database does', async () => {
        await dataSource.destroy();

        for (const where of [
            or(eq('id', 'foo'), eq('name', 'a')),
            not(inArray('id', ['foo'])),
            ne('id', 'foo'),
        ]) {
            await expect(users.findManyBy(where)).rejects.toMatchObject({ code: 'keyValueInvalid' });
        }
    });
});
