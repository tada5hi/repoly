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
    isEntityError,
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
import { createTestDataSource, databaseType } from '../data-source';

const isNamed = databaseType !== 'better-sqlite3';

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
        // sqlite names no constraint
        expect((error as EntityRelationError).relation).toBe(isNamed ? 'folder' : undefined);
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
        expect((error as EntityRelationError).relation).toBe(isNamed ? 'folder' : undefined);
        expect(isDatabaseForeignKeyViolationError((error as EntityRelationError).cause)).toBe(true);
        expect(await folders.findOneById(folder.id)).not.toBeNull();

        await expect(folders.removeMany([folder])).rejects.toBeInstanceOf(EntityRelationError);
        expect(await folders.findOneById(folder.id)).not.toBeNull();
    });

    it('should name the relation a lookup did not find', async () => {
        await expect(documents.validateRelations({ folderId: randomUUID() })).rejects.toMatchObject({ relation: 'folder' });
    });

    it('should answer null for a column that takes none with a validation error that names it', async () => {
        const error = await documents.insert(documents.create({ folderId: null }))
            .catch((e: unknown) => e);

        expect(error).toBeInstanceOf(EntityValidationError);
        expect(isEntityRelationError(error)).toBe(false);
        expect((error as EntityValidationError).property).toBe('name');
    });

    it.skipIf(databaseType === 'better-sqlite3')('should answer a value of a wrong size or type without quoting it', async () => {
        const text = 'secret'.repeat(100);
        const long = await documents.insert(documents.create({ name: text })).catch((e: unknown) => e);
        const wrong = await documents.insert(documents.create({ name: 'foo', position: text as never })).catch((e: unknown) => e);

        for (const error of [long, wrong]) {
            expect(error).toBeInstanceOf(EntityValidationError);
            expect(isEntityRelationError(error)).toBe(false);
            expect(JSON.stringify(error)).not.toContain('secret');
        }

        // postgres names no column for either
        const isMySQL = databaseType === 'mysql';

        expect((long as EntityValidationError).property).toBe(isMySQL ? 'name' : undefined);
        expect((wrong as EntityValidationError).property).toBe(isMySQL ? 'position' : undefined);
    });

    it.each([
        ['null', null, undefined],
        ['undefined that clears', undefined, { undefined: 'clear' as const }],
    ])('should store a merged reference over an attached object that is %s in the data', async (_name, empty, options) => {
        const [a, b] = await folders.saveMany(['a', 'b'].map((name) => folders.create({ name })));
        const stored = await documents.save(documents.create({
            name: 'foo', 
            folder: a, 
            archive: a, 
        }));
        const load = () => dataSource.getRepository(DocumentEntity).findOneOrFail({
            where: { id: stored.id },
            relations: { folder: true, archive: true },
        });

        await documents.save(documents.merge(await load(), {
            folderId: b!.id,
            folder: empty,
            archive: empty,
        }, options));

        expect(await load()).toMatchObject({
            folderId: b!.id, 
            folder: { name: 'b' }, 
            archive: null, 
        });

        await documents.save(documents.merge(await load(), { folderId: empty, folder: empty }, options));

        expect(await load()).toMatchObject({ folderId: null, folder: null });
    });

    it('should not name a column of another table the write reached', async () => {
        class LinkedRepository extends DocumentRepository {
            async link(): Promise<unknown> {
                return this.persist(() => this.repository.manager.insert(FolderEntity, { name: null as never }));
            }
        }

        const error = await new LinkedRepository(dataSource.getRepository(DocumentEntity)).link().catch((e: unknown) => e);

        expect(error).toBeInstanceOf(EntityValidationError);
        expect((error as EntityValidationError).property).toBeUndefined();
    });

    it('should leave any other error of a write as it is', async () => {
        const error = await documents.updateById(randomUUID(), { name: 'foo' }).then(() => dataSource.destroy())
            .then(() => documents.insert(documents.create({ name: 'foo' })))
            .catch((e: unknown) => e);

        await dataSource.initialize();

        expect(error).toBeInstanceOf(Error);
        expect(isEntityError(error)).toBe(false);
    });
});
