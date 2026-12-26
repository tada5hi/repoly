/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import type { AttributeValue } from 'repoly';
import type { DataSource } from 'typeorm';
import {
    afterEach,
    beforeEach,
    describe,
    expect,
    it,
} from 'vitest';
import { AccountEntity } from '../data/account';
import { AccountAttributeEntity } from '../data/account-attribute';
import { AccountAttributeRepository } from '../data/account-attribute-repository';
import { AccountRepository } from '../data/account-repository';
import { DraftEntity } from '../data/draft';
import { DraftRepository } from '../data/draft-repository';
import { GroupEntity } from '../data/group';
import { HookedMemberRepository } from '../data/hooked-member-repository';
import { MemberEntity } from '../data/member';
import { MemberRepository } from '../data/member-repository';
import { RenamingDraftRepository } from '../data/renaming-draft-repository';
import { createTestDataSource, databaseType } from '../data-source';

/** Renames another draft per removed one, and refuses the one named `locked`. */
class HookedDraftRepository extends DraftRepository {
    static removed: string[] = [];

    protected override async beforeRemove(entity: DraftEntity): Promise<void> {
        HookedDraftRepository.removed.push(entity.name);

        await this.repository.insert({ name: `removed:${entity.name}` });

        if (entity.name === 'locked') {
            throw new Error('locked');
        }
    }
}

describe('repository/module: removeManyBy', () => {
    let dataSource: DataSource;
    let drafts: HookedDraftRepository;

    const names = async () => (await drafts.findManyBy({})).map(({ name }) => name).sort();

    beforeEach(async () => {
        dataSource = await createTestDataSource([
            AccountAttributeEntity,
            AccountEntity,
            DraftEntity,
            GroupEntity,
            MemberEntity,
        ]);
        drafts = new HookedDraftRepository(dataSource.getRepository(DraftEntity));
        HookedDraftRepository.removed = [];
        await drafts.saveMany(['a', 'b', 'c'].map((name) => drafts.create({ name })));
    });

    afterEach(async () => {
        await dataSource.destroy();
    });

    it('should run an overridden hook per row, unless it must not read', async () => {
        expect(await drafts.removeManyBy({ name: ['a', 'b'] })).toBe(2);
        expect([...HookedDraftRepository.removed].sort()).toEqual(['a', 'b']);
        expect(await drafts.removeManyBy({ name: 'c' }, { load: false })).toBe(1);
        expect(HookedDraftRepository.removed).toHaveLength(2);
        expect(await names()).toEqual(['removed:a', 'removed:b']);
    });

    it('should keep every row, and undo the hook, when it throws', async () => {
        await drafts.insert(drafts.create({ name: 'locked' }));

        await expect(drafts.removeManyBy({ name: ['a', 'locked'] })).rejects.toThrow('locked');
        expect(await names()).toEqual(['a', 'b', 'c', 'locked']);
    });

    it.each([true, false])('should not match a soft-deleted row (load: %s)', async (load) => {
        await dataSource.getRepository(DraftEntity).softDelete({ name: 'a' });

        expect(await drafts.removeManyBy({ name: ['a', 'b'] }, { load })).toBe(1);
        expect(await dataSource.getRepository(DraftEntity).findOne({ where: { name: 'a' }, withDeleted: true })).not.toBeNull();
    });

    it('should refuse a condition on a relation', async () => {
        const members = new MemberRepository(dataSource.getRepository(MemberEntity));

        await members.save(members.create({ name: 'foo' }));

        await expect(members.removeManyBy({ group: { name: 'staff' } })).rejects.toThrow(TypeError);
        expect(await members.removeManyBy({ name: 'foo' })).toBe(1);
    });

    it('should remove the row the hook ran for, also when the hook changes its key', async () => {
        const [a, b] = await drafts.findManyBy({ name: ['a', 'b'] });

        const renaming = new RenamingDraftRepository(dataSource.getRepository(DraftEntity));

        RenamingDraftRepository.id = b!.id;

        expect(await renaming.removeManyBy({ name: a!.name })).toBe(1);
        expect(await drafts.findOneById(a!.id)).toBeNull();
        expect(await drafts.findOneById(b!.id)).not.toBeNull();
    });

    it('should hand the hook a row with its eager relations', async () => {
        const group = await dataSource.getRepository(GroupEntity).save({ name: 'staff' });
        const members = new HookedMemberRepository(dataSource.getRepository(MemberEntity));

        await members.save(members.create({ name: 'foo', group }));

        expect(await members.removeManyBy({ name: 'foo' })).toBe(1);
        expect(members.removed).toMatchObject([{ name: 'foo', group: { id: group.id } }]);
    });

    // postgres stores no other id in a uuid column
    it.runIf(databaseType !== 'postgres')('should remove a row whose id is none to the repository', async () => {
        await dataSource.getRepository(DraftEntity).insert({ id: 'legacy', name: 'legacy' });

        expect(await drafts.removeManyBy({ name: 'legacy' })).toBe(1);
        expect(await dataSource.getRepository(DraftEntity).countBy({ name: 'legacy' })).toBe(0);
    });

    it('should leave the internal rows of an attribute store alone', async () => {
        const accounts = new AccountRepository(dataSource.getRepository(AccountEntity));
        const attributes = new AccountAttributeRepository(dataSource.getRepository(AccountAttributeEntity));
        const attribute: Record<string, AttributeValue> = { team: 'a' };
        const { id } = await accounts.insert(accounts.create({
            name: 'foo',
            locale: 'de',
            attributes: attribute,
        }));

        await expect(attributes.removeManyBy({})).rejects.toThrow(TypeError);
        expect(await attributes.removeManyBy({ accountId: id })).toBe(1);
        expect(await accounts.findOneById(id)).toMatchObject({ locale: 'de', attributes: {} });
    });
});
