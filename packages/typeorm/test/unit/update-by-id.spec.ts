/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import { randomUUID } from 'node:crypto';
import { EntityRelationError } from 'repoly';
import type { DataSource } from 'typeorm';
import { IsNull, Not } from 'typeorm';
import { isDatabaseForeignKeyViolationError } from 'typeorm-extension';
import {
    afterEach,
    beforeEach,
    describe,
    expect,
    it,
} from 'vitest';
import { readAttributeValues } from '../attribute';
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
import { LabelEntity } from '../data/label';
import { createTestDataSource, databaseType, recordStatements } from '../data-source';

const ENTITIES = [FolderEntity, DocumentEntity, AccountEntity, AccountAttributeEntity, LabelEntity, DraftEntity];

describe('updateById', () => {
    let dataSource: DataSource;
    let folders: FolderRepository;
    let documents: DocumentRepository;
    let accounts: AccountRepository;
    let statements: string[];

    beforeEach(async () => {
        statements = [];
        dataSource = await createTestDataSource(ENTITIES, recordStatements(statements));
        folders = new FolderRepository(dataSource.getRepository(FolderEntity));
        documents = new DocumentRepository(dataSource.getRepository(DocumentEntity));
        accounts = new AccountRepository(dataSource.getRepository(AccountEntity));
    });

    afterEach(async () => {
        await dataSource.destroy();
    });

    it.runIf(databaseType === 'mysql')('should answer false in a transaction for a row removed after its snapshot', async () => {
        const { id } = await folders.insert(folders.create({ name: 'inbox' }));

        const output = await folders.transaction(async (repository) => {
            // REPEATABLE READ: the first plain read fixes what later plain reads see
            await repository.findManyBy({ id });
            // on another connection
            await dataSource.getRepository(FolderEntity).delete({ id });

            return [
                await repository.updateById(id, { name: 'outbox' }),
                await repository.updateById(id, {}),
            ];
        });

        expect(output).toEqual([false, false]);
    });

    it('should run one update and nothing else', async () => {
        const { id } = await documents.insert(documents.create({ name: 'foo' }));

        statements.length = 0;

        expect(await documents.updateById(id, { name: 'bar', note: null })).toBe(true);
        expect(statements).toHaveLength(1);
        expect(statements[0]).toMatch(/^UPDATE /);

        statements.length = 0;

        expect(await documents.updateById(randomUUID(), { name: 'baz' })).toBe(false);
        // mysql may count changed rows: an update that reports none is followed by a read
        expect(statements.map((statement) => statement.split(' ')[0]))
            .toEqual(databaseType === 'mysql' ? ['UPDATE', 'SELECT'] : ['UPDATE']);
    });

    it('should run one read for a patch without a defined property, and nothing for an id no row can have', async () => {
        const { id } = await documents.insert(documents.create({ name: 'foo' }));

        statements.length = 0;

        expect(await documents.updateById(id, { name: undefined })).toBe(true);
        expect(statements).toHaveLength(1);
        expect(statements[0]).toMatch(/^SELECT /);

        statements.length = 0;

        expect(await documents.updateById('foo', { name: 'bar' })).toBe(false);
        expect(statements).toHaveLength(0);
    });

    it.each([
        ['null', null],
        ['zero', 0],
        ['a list', ['foo']],
        ['an operator of typeorm', Not(IsNull())],
    ])('should run nothing for %s as id', async (_name, id) => {
        await documents.insert(documents.create({ name: 'foo' }));

        statements.length = 0;

        await expect(documents.updateById(id as never, { name: 'bar' })).rejects.toBeInstanceOf(TypeError);
        await expect(documents.updateById(id as never, {})).rejects.toBeInstanceOf(TypeError);
        expect(statements).toHaveLength(0);
    });

    describe('columns typeorm writes itself', () => {
        let drafts: DraftRepository;

        const readDraft = (id: string) => dataSource.getRepository(DraftEntity).findOne({ where: { id }, withDeleted: true });

        beforeEach(() => {
            drafts = new DraftRepository(dataSource.getRepository(DraftEntity));
        });

        it('should count the version up', async () => {
            const { id } = await drafts.insert(drafts.create({ name: 'foo' }));

            expect(await drafts.updateById(id, { name: 'bar' })).toBe(true);
            expect(await readDraft(id)).toMatchObject({ name: 'bar', version: 2 });
        });

        it.each([
            ['the create date', { createdAt: new Date(0) }],
            ['the update date', { updatedAt: new Date(0) }],
            ['the delete date', { deletedAt: new Date(0) }],
            ['the delete date as null', { deletedAt: null }],
            ['the version', { version: 10 }],
            ['a function as a value', { name: () => 'upper(name)' }],
        ])('should refuse %s', async (_name, patch) => {
            const { id } = await drafts.insert(drafts.create({ name: 'foo' }));

            statements.length = 0;

            await expect(drafts.updateById(id, { name: 'bar', ...patch } as never)).rejects.toBeInstanceOf(TypeError);
            expect(statements).toHaveLength(0);
            expect(await readDraft(id)).toMatchObject({ name: 'foo', version: 1 });
        });

        it('should answer false for a soft-deleted row and write nothing, as the reads do', async () => {
            const { id } = await drafts.insert(drafts.create({ name: 'foo' }));

            await dataSource.getRepository(DraftEntity).softDelete({ id });

            const stored = await readDraft(id);

            expect(stored?.deletedAt).toBeInstanceOf(Date);
            expect(await drafts.findOneById(id)).toBeNull();

            expect(await drafts.updateById(id, { name: 'bar' })).toBe(false);
            expect(await drafts.updateById(id, {})).toBe(false);
            expect(await readDraft(id)).toEqual(stored);
        });
    });

    it('should set the update date as the database does for an update', async () => {
        const { id } = await documents.insert(documents.create({ name: 'foo', updatedAt: new Date(0) }));

        expect((await documents.findOneById(id))?.updatedAt.getFullYear()).toBe(new Date(0).getFullYear());

        await documents.updateById(id, { position: 2 });

        const document = await documents.findOneById(id);

        expect(document?.position).toBe(2);
        expect(Date.now() - document!.updatedAt.getTime()).toBeLessThan(24 * 60 * 60 * 1000);
    });

    it('should store a value in the form of its column', async () => {
        const labels = dataSource.getRepository(LabelEntity);
        const { id } = await labels.save({ text: 'old' });

        class LabelRepository extends DocumentRepository {
            constructor() {
                super(labels as never);
                this.options = {
                    alias: 'label',
                    target: LabelEntity,
                    entity: 'label',
                };
            }
        }

        expect(await new LabelRepository().updateById(id, { text: 'new' } as never)).toBe(true);

        const [row] = await dataSource.query('SELECT text FROM label');

        expect(row.text).toEqual('stored:new');
        expect((await labels.findOneByOrFail({ id })).text).toEqual('new');
    });

    it.each([
        ['the object of a relation', { folder: { id: randomUUID() } }],
        ['a relation without a property for its reference value', { archive: { id: randomUUID() } }],
        ['the column of such a relation', { archiveId: randomUUID() }],
        ['a column declared as not updatable', { origin: 'import' }],
        ['a column by its database name', { 'document.name': 'bar' }],
    ])('should refuse %s', async (_name, patch) => {
        const { id } = await documents.insert(documents.create({ name: 'foo' }));

        statements.length = 0;

        await expect(documents.updateById(id, patch as never)).rejects.toBeInstanceOf(TypeError);
        expect(statements).toHaveLength(0);
    });

    it('should answer a reference to nothing with a relation error', async () => {
        const folder = await folders.save(folders.create({ name: 'inbox' }));
        const { id } = await documents.insert(documents.create({ name: 'foo' }));

        const error = await documents.updateById(id, { folderId: randomUUID() }).catch((e: unknown) => e);

        expect(error).toBeInstanceOf(EntityRelationError);
        expect(isDatabaseForeignKeyViolationError((error as EntityRelationError).cause)).toBe(true);
        expect((await documents.findOneById(id))?.folderId).toBeNull();

        expect(await documents.updateById(id, { folderId: folder.id })).toBe(true);
        expect((await documents.findOneById(id))?.folderId).toEqual(folder.id);
    });

    describe('attribute store', () => {
        it('should update the columns of the parent and leave its attribute rows', async () => {
            const { id } = await accounts.insert(accounts.create({
                name: 'foo',
                locale: 'de',
                attributes: { department: 'it' },
            }));

            expect(await accounts.updateById(id, { name: 'bar', tenantId: 'a' })).toBe(true);

            const account = await accounts.findOneById(id);

            expect(account).toMatchObject({
                name: 'bar',
                tenantId: 'a',
                locale: 'de',
                attributes: { department: 'it' },
            });
            expect(await readAttributeValues(dataSource, id)).toEqual({ department: 'it', locale: 'de' });
        });

        it.each([
            ['a property of the store', { locale: 'en' }],
            ['the custom attributes', { attributes: { department: 'hr' } }],
            ['an embedded object', { contact: { email: 'a@example.com' } }],
            ['a column of an embedded object', { 'contact.email': 'a@example.com' }],
        ])('should refuse %s', async (_name, patch) => {
            const { id } = await accounts.insert(accounts.create({ name: 'foo', locale: 'de' }));

            await expect(accounts.updateById(id, patch as never)).rejects.toBeInstanceOf(TypeError);
            expect((await accounts.findOneById(id))?.locale).toEqual('de');
        });

        it('should refuse an update by id of an attribute row', async () => {
            const attributes = new AccountAttributeRepository(dataSource.getRepository(AccountAttributeEntity));
            const { id: accountId } = await accounts.insert(accounts.create({ name: 'foo', locale: 'de' }));
            const { id } = await attributes.save(attributes.create({
                accountId,
                name: 'department',
                value: 'it',
            }));

            await expect(attributes.updateById(id, { value: 'hr' })).rejects.toBeInstanceOf(TypeError);
            expect((await attributes.findOneById(id))?.value).toEqual('it');
        });
    });

    describe.runIf(databaseType === 'mysql')('a driver that counts changed rows', () => {
        let changed: DataSource;

        beforeEach(async () => {
            changed = await createTestDataSource(ENTITIES, { ...recordStatements(statements), flags: ['-FOUND_ROWS'] });
        });

        afterEach(async () => {
            await changed.destroy();
        });

        it('should answer true for a row that holds the values already', async () => {
            const repository = new FolderRepository(changed.getRepository(FolderEntity));
            const { id } = await repository.insert(repository.create({ name: 'inbox' }));

            // the driver reports no row for it
            expect((await changed.getRepository(FolderEntity).update({ id }, { name: 'inbox' })).affected).toBe(0);

            statements.length = 0;

            expect(await repository.updateById(id, { name: 'inbox' })).toBe(true);
            expect(statements.map((statement) => statement.split(' ')[0])).toEqual(['UPDATE', 'SELECT']);

            expect(await repository.updateById(randomUUID(), { name: 'inbox' })).toBe(false);

            statements.length = 0;

            expect(await repository.updateById(id, { name: 'outbox' })).toBe(true);
            expect(statements).toHaveLength(1);
        });
    });
});
