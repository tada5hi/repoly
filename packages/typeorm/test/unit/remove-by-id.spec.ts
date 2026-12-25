/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import { randomUUID } from 'node:crypto';
import { EntityRelationError } from 'repoly';
import type { DataSource, Repository } from 'typeorm';
import { IsNull, Not } from 'typeorm';
import { isDatabaseForeignKeyViolationError } from 'typeorm-extension';
import {
    afterEach,
    beforeEach,
    describe,
    expect,
    it,
} from 'vitest';
import { TypeormEntityRepository } from '../../src';
import { readAttributeRows } from '../attribute';
import { AccountEntity } from '../data/account';
import { AccountAttributeEntity } from '../data/account-attribute';
import { AccountAttributeRepository } from '../data/account-attribute-repository';
import { AccountRepository } from '../data/account-repository';
import { DocumentEntity } from '../data/document';
import { DocumentRepository } from '../data/document-repository';
import { DraftEntity } from '../data/draft';
import { DraftRepository } from '../data/draft-repository';
import { FolderEntity } from '../data/folder';
import { FolderRepository } from '../data/folder-repository';
import { createTestDataSource, recordStatements } from '../data-source';

/** Counts the removals its hook saw. */
class HookedFolderRepository extends TypeormEntityRepository<FolderEntity> {
    static removed: string[] = [];

    constructor(repository: Repository<FolderEntity>) {
        super(repository, {
            alias: 'folder',
            target: FolderEntity,
            entity: 'folder',
        });
    }

    protected override async beforeRemove(entity: FolderEntity): Promise<void> {
        HookedFolderRepository.removed.push(entity.id);
    }
}

describe('removeById', () => {
    let dataSource: DataSource;
    let folders: FolderRepository;
    let documents: DocumentRepository;
    let accounts: AccountRepository;
    let attributes: AccountAttributeRepository;
    let statements: string[];

    beforeEach(async () => {
        statements = [];
        dataSource = await createTestDataSource(
            [FolderEntity, DocumentEntity, AccountEntity, AccountAttributeEntity, DraftEntity],
            recordStatements(statements),
        );
        folders = new FolderRepository(dataSource.getRepository(FolderEntity));
        documents = new DocumentRepository(dataSource.getRepository(DocumentEntity));
        accounts = new AccountRepository(dataSource.getRepository(AccountEntity));
        attributes = new AccountAttributeRepository(dataSource.getRepository(AccountAttributeEntity));
        HookedFolderRepository.removed = [];
    });

    afterEach(async () => {
        await dataSource.destroy();
    });

    it('should run one delete and nothing else', async () => {
        const { id } = await folders.insert(folders.create({ name: 'inbox' }));

        statements.length = 0;

        expect(await folders.removeById(id)).toBe(true);
        expect(await folders.removeById(id)).toBe(false);
        expect(statements.map((statement) => statement.split(' ')[0])).toEqual(['DELETE', 'DELETE']);
    });

    it('should run nothing for an id no row can have', async () => {
        await folders.insert(folders.create({ name: 'inbox' }));

        statements.length = 0;

        expect(await folders.removeById('foo')).toBe(false);
        expect(statements).toHaveLength(0);
    });

    it.each([
        ['null', null],
        ['zero', 0],
        ['a list', ['foo']],
        ['an operator of typeorm', Not(IsNull())],
    ])('should run nothing for %s as id', async (_name, id) => {
        const folder = await folders.insert(folders.create({ name: 'inbox' }));

        statements.length = 0;

        await expect(folders.removeById(id as never)).rejects.toBeInstanceOf(TypeError);
        expect(statements).toHaveLength(0);
        expect(await folders.findManyBy({})).toEqual([folder]);
    });

    it('should delete a soft-deleted row, as remove does', async () => {
        const drafts = new DraftRepository(dataSource.getRepository(DraftEntity));
        const rows = dataSource.getRepository(DraftEntity);
        const first = await drafts.insert(drafts.create({ name: 'foo' }));
        const second = await drafts.insert(drafts.create({ name: 'bar' }));

        await rows.softDelete([first.id, second.id]);

        expect(await drafts.findManyBy({})).toEqual([]);
        expect(await rows.count({ withDeleted: true })).toBe(2);

        expect(await drafts.removeById(first.id)).toBe(true);
        expect(await rows.count({ withDeleted: true })).toBe(1);

        await drafts.remove(second);

        expect(await rows.count({ withDeleted: true })).toBe(0);
    });

    it('should not run the hook of a removal', async () => {
        const hooked = new HookedFolderRepository(dataSource.getRepository(FolderEntity));
        const first = await hooked.insert(hooked.create({ name: 'inbox' }));
        const second = await hooked.insert(hooked.create({ name: 'outbox' }));

        expect(await hooked.removeById(first.id)).toBe(true);
        expect(HookedFolderRepository.removed).toEqual([]);

        await hooked.remove(second);

        expect(HookedFolderRepository.removed).toEqual([second.id]);
        expect(await hooked.findManyBy({})).toEqual([]);
    });

    it('should answer the removal of a row that is still referred to with a relation error', async () => {
        const folder = await folders.insert(folders.create({ name: 'inbox' }));
        const document = await documents.insert(documents.create({ name: 'foo', folderId: folder.id }));

        const error = await folders.removeById(folder.id).catch((e: unknown) => e);

        expect(error).toBeInstanceOf(EntityRelationError);
        expect((error as EntityRelationError).message).toEqual(expect.stringContaining('folder'));
        expect(isDatabaseForeignKeyViolationError((error as EntityRelationError).cause)).toBe(true);
        expect(await folders.findOneById(folder.id)).not.toBeNull();

        expect(await documents.removeById(document.id)).toBe(true);
        expect(await folders.removeById(folder.id)).toBe(true);
    });

    describe('attribute store', () => {
        it('should leave the attribute rows of the parent to the foreign key, as remove does', async () => {
            const first = await accounts.insert(accounts.create({
                name: 'foo',
                locale: 'de',
                attributes: { department: 'it' },
            }));
            const second = await accounts.insert(accounts.create({
                name: 'bar',
                locale: 'en',
                attributes: { department: 'hr' },
            }));

            statements.length = 0;

            expect(await accounts.removeById(first.id)).toBe(true);
            expect(statements.map((statement) => statement.split(' ')[0])).toEqual(['DELETE']);
            expect(await readAttributeRows(dataSource, first.id)).toEqual([]);
            expect(await readAttributeRows(dataSource, second.id)).toHaveLength(2);

            await accounts.remove(second);

            expect(await readAttributeRows(dataSource, second.id)).toEqual([]);
        });

        it('should remove a custom row of an attribute repository, and no internal one', async () => {
            const { id: accountId } = await accounts.insert(accounts.create({
                name: 'foo',
                locale: 'de',
                attributes: { department: 'it' },
            }));
            const [internal] = await readAttributeRows(dataSource, accountId, 'internal');
            const [custom] = await readAttributeRows(dataSource, accountId, 'custom');

            statements.length = 0;

            expect(await attributes.removeById(internal!.id)).toBe(false);
            expect(await attributes.removeById(randomUUID())).toBe(false);
            expect(await attributes.removeById(custom!.id)).toBe(true);
            expect(await attributes.removeById(custom!.id)).toBe(false);
            expect(statements.map((statement) => statement.split(' ')[0])).toEqual(['DELETE', 'DELETE', 'DELETE', 'DELETE']);

            expect((await readAttributeRows(dataSource, accountId)).map((row) => row.name)).toEqual(['locale']);
        });
    });
});
