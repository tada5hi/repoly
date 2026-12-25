/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import { randomUUID } from 'node:crypto';
import {
    EntityRelationError,
    EntityValidationError,
    isEntityRelationError,
    isEntityValidationError,
} from 'repoly';
import type { DataSource } from 'typeorm';
import { isDatabaseForeignKeyViolationError } from 'typeorm-extension';
import {
    afterEach,
    beforeEach,
    describe,
    expect,
    it,
} from 'vitest';
import { DocumentEntity } from '../data/document';
import { DocumentRepository } from '../data/document-repository';
import { FolderEntity } from '../data/folder';
import { FolderRepository } from '../data/folder-repository';
import { createTestDataSource } from '../data-source';

describe('relation errors', () => {
    let dataSource: DataSource;
    let folders: FolderRepository;
    let documents: DocumentRepository;

    const expectRelationError = (error: unknown) => {
        expect(error).toBeInstanceOf(EntityRelationError);
        expect(error).toBeInstanceOf(EntityValidationError);
        expect(isEntityRelationError(error)).toBe(true);
        expect(isEntityValidationError(error)).toBe(true);
        expect((error as EntityRelationError).message).toEqual(expect.stringContaining('document'));
        expect(isDatabaseForeignKeyViolationError((error as EntityRelationError).cause)).toBe(true);
    };

    beforeEach(async () => {
        dataSource = await createTestDataSource([FolderEntity, DocumentEntity]);
        folders = new FolderRepository(dataSource.getRepository(FolderEntity));
        documents = new DocumentRepository(dataSource.getRepository(DocumentEntity));
    });

    afterEach(async () => {
        await dataSource.destroy();
    });

    it('should answer an insert that refers to nothing with a relation error', async () => {
        const error = await documents.insert(documents.create({ name: 'foo', folderId: randomUUID() }))
            .catch((e: unknown) => e);

        expectRelationError(error);
        expect(await documents.findManyBy({})).toEqual([]);
    });

    it('should answer a save that refers to nothing with a relation error', async () => {
        const document = await documents.save(documents.create({ name: 'foo' }));

        const error = await documents.save(documents.merge(document, { folderId: randomUUID() }))
            .catch((e: unknown) => e);

        expectRelationError(error);
        expect((await documents.findOneById(document.id))?.folderId).toBeNull();
    });

    it('should answer many saves of which one refers to nothing with a relation error', async () => {
        const error = await documents.saveMany([
            documents.create({ name: 'foo' }),
            documents.create({ name: 'bar', folderId: randomUUID() }),
        ]).catch((e: unknown) => e);

        expectRelationError(error);
    });

    it('should answer the removal of an entity that is still referred to with a relation error', async () => {
        const folder = await folders.save(folders.create({ name: 'inbox' }));

        await documents.save(documents.create({ name: 'foo', folderId: folder.id }));

        const error = await folders.remove(folder).catch((e: unknown) => e);

        expect(error).toBeInstanceOf(EntityRelationError);
        expect((error as EntityRelationError).message).toEqual(expect.stringContaining('folder'));
        expect(isDatabaseForeignKeyViolationError((error as EntityRelationError).cause)).toBe(true);
        expect(await folders.findOneById(folder.id)).not.toBeNull();

        await expect(folders.removeMany([folder])).rejects.toBeInstanceOf(EntityRelationError);
        expect(await folders.findOneById(folder.id)).not.toBeNull();
    });

    it('should leave any other error of a write as it is', async () => {
        const error = await documents.insert(documents.create({ folderId: null }))
            .catch((e: unknown) => e);

        expect(error).toBeInstanceOf(Error);
        expect(isEntityValidationError(error)).toBe(false);
    });
});
