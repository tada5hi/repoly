/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import { randomUUID } from 'node:crypto';
import { EntityConflictError, EntityRelationError } from 'repoly';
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
import { DocumentEntity } from '../data/document';
import { DocumentRepository } from '../data/document-repository';
import { DraftEntity } from '../data/draft';
import { DraftRepository } from '../data/draft-repository';
import { FolderEntity } from '../data/folder';
import { FolderRepository } from '../data/folder-repository';
import { createTestDataSource, databaseType, recordStatements } from '../data-source';

/** Writes through an override, so that no single statement may replace it. */
class UpperDocumentRepository extends DocumentRepository {
    protected override async saveRow(entity: DocumentEntity): Promise<DocumentEntity> {
        entity.note = entity.note?.toUpperCase() ?? null;

        return super.saveRow(entity);
    }

    protected override async insertRow(entity: DocumentEntity): Promise<DocumentEntity> {
        entity.note = entity.note?.toUpperCase() ?? null;

        return super.insertRow(entity);
    }
}

describe('repository/module: upsert', () => {
    let dataSource: DataSource;
    let documents: DocumentRepository;
    let drafts: DraftRepository;
    let accounts: AccountRepository;

    beforeEach(async () => {
        dataSource = await createTestDataSource([
            AccountAttributeEntity,
            AccountEntity,
            DocumentEntity,
            DraftEntity,
            FolderEntity,
        ]);
        documents = new DocumentRepository(dataSource.getRepository(DocumentEntity));
        drafts = new DraftRepository(dataSource.getRepository(DraftEntity));
        accounts = new AccountRepository(dataSource.getRepository(AccountEntity));
    });

    afterEach(async () => {
        await dataSource.destroy();
    });

    describe.each([
        ['the default writes', DocumentRepository],
        ['an override of the writes', UpperDocumentRepository],
    ])('with %s', (_name, Repository) => {
        beforeEach(() => {
            documents = new Repository(dataSource.getRepository(DocumentEntity));
        });

        it('should reset what the entity leaves out, and keep what no update writes', async () => {
            const folders = new FolderRepository(dataSource.getRepository(FolderEntity));
            const folder = await folders.insert(folders.create({ name: 'inbox' }));
            const { id } = await documents.insert(documents.create({
                name: 'foo',
                position: 3,
                note: 'BAR',
                origin: 'import',
                folderId: folder.id,
                archive: folder,
            }));

            const stored = await documents.upsert(documents.create({ name: 'foo', origin: 'other' }), { by: ['name'] });

            expect(stored).toBeInstanceOf(DocumentEntity);
            expect(stored).toMatchObject({
                id,
                name: 'foo',
                position: 0,
                note: null,
                origin: 'import',
                folderId: null,
            });

            const row = await dataSource.getRepository(DocumentEntity).findOneOrFail({ where: { id }, relations: { archive: true } });

            expect(row.archive).toBeNull();
        });

        it('should answer what a read answers', async () => {
            const inserted = await documents.upsert(documents.create({ name: 'foo', note: 'A' }));

            expect(await documents.findOneBy({ id: inserted.id })).toEqual(inserted);

            const replaced = await documents.upsert(documents.create({ name: 'foo', note: 'B' }), { by: ['name'] });

            expect(await documents.findOneBy({ id: inserted.id })).toEqual(replaced);
            expect(replaced.note).toBe('B');
        });

        it('should replace the row a parallel call inserted', async () => {
            const stored = await Promise.all(['1', '2', '3', '4', '5', '6'].map((note) => (
                documents.upsert(documents.create({ name: 'foo', note }), { by: ['name'] })
            )));

            expect(new Set(stored.map((entity) => entity.id)).size).toBe(1);
            expect(await documents.findManyBy({})).toHaveLength(1);
        });

        it('should go on in a transaction after a refused upsert that does not join', async () => {
            const taken = await documents.insert(documents.create({ name: 'foo' }));

            await documents.transaction(async (tx) => {
                await tx.upsert(tx.create({ name: 'bar' }), { by: ['name'] });
                await expect(tx.transaction(
                    (nested) => nested.upsert(nested.create({ name: 'foo' })),
                    { join: false },
                )).rejects.toBeInstanceOf(EntityConflictError);
                await tx.upsert(tx.create({ name: 'foo', note: 'NEW' }), { by: ['name'] });
            });

            expect((await documents.findManyBy({})).map(({ name }) => name).sort()).toEqual(['bar', 'foo']);
            expect((await documents.findOneById(taken.id))?.note).toBe('NEW');
        });

        it('should refuse a reference to nothing', async () => {
            await expect(documents.upsert(documents.create({ name: 'foo', folderId: randomUUID() })))
                .rejects.toBeInstanceOf(EntityRelationError);
        });
    });

    it('should run the override of a write', async () => {
        const repository = new UpperDocumentRepository(dataSource.getRepository(DocumentEntity));

        expect((await repository.upsert(repository.create({ name: 'foo', note: 'a' }))).note).toBe('A');
        expect((await repository.upsert(repository.create({ name: 'foo', note: 'b' }), { by: ['name'] })).note).toBe('B');
    });

    it.runIf(databaseType === 'postgres')('should write in one statement', async () => {
        const statements: string[] = [];

        await dataSource.destroy();
        dataSource = await createTestDataSource([DocumentEntity, FolderEntity], recordStatements(statements));
        documents = new DocumentRepository(dataSource.getRepository(DocumentEntity));
        statements.length = 0;

        await documents.upsertMany(['a', 'b'].map((name) => documents.create({ name })), { by: ['name'] });

        // in a transaction, since a trigger may leave a row out
        expect(statements.filter((statement) => /^(?:INSERT|UPDATE|SELECT .* FROM)/.test(statement))).toEqual([
            expect.stringMatching(/ON CONFLICT .* DO UPDATE .* RETURNING/),
        ]);
    });

    it('should count the version up, keep the create date and bring a soft-deleted row back', async () => {
        const { id } = await drafts.insert(drafts.create({ name: 'foo' }));

        await dataSource.getRepository(DraftEntity).update(id, { createdAt: new Date('2020-01-02T03:04:05Z') });
        await dataSource.getRepository(DraftEntity).softDelete(id);

        const before = await dataSource.getRepository(DraftEntity).findOneOrFail({ where: { id }, withDeleted: true });
        const stored = await drafts.upsert(drafts.create({ id, name: 'bar' }));

        expect(stored.deletedAt).toBeNull();
        expect(stored.createdAt).toEqual(before.createdAt);
        expect(stored.version).toBe(before.version + 1);
        expect(await drafts.findManyBy({})).toEqual([stored]);
    });

    describe('attribute store', () => {
        it('should write the attributes of an inserted and of a replaced entity', async () => {
            const inserted = await accounts.upsert(accounts.create({
                name: 'foo',
                locale: 'de',
                attributes: { team: 'a' },
            }), { by: ['name'] });

            expect(inserted).toMatchObject({ locale: 'de', attributes: { team: 'a' } });

            const replaced = await accounts.upsert(accounts.create({
                name: 'foo',
                tenantId: 'x',
                attributes: { role: 'b' },
            }), { by: ['name'] });

            // the store writes as by a save: what the entity leaves out stays
            expect(replaced).toMatchObject({
                id: inserted.id,
                tenantId: 'x',
                locale: 'de',
                attributes: { team: 'a', role: 'b' },
            });
        });

        it('should not serve the rows of the store', async () => {
            const attributes = new AccountAttributeRepository(dataSource.getRepository(AccountAttributeEntity));

            await expect(attributes.upsert(attributes.create({ name: 'foo' }))).rejects.toThrow(TypeError);
            await expect(attributes.upsertMany()).rejects.toThrow(TypeError);
        });
    });
});
