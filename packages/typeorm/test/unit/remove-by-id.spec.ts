/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

/* eslint-disable max-classes-per-file */

import { randomUUID } from 'node:crypto';
import type { EntityRepositoryByIdOptions } from 'repoly';
import { EntityRelationError } from 'repoly';
import type { 
    DataSource, 
    EntityManager, 
    RemoveEvent, 
    Repository, 
} from 'typeorm';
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
import { createTestDataSource, databaseType, recordStatements } from '../data-source';

const hasRowLocks = databaseType !== 'better-sqlite3';

/** The first word of each statement. */
const readVerbs = (statements: string[]) => statements.map((statement) => statement.split(' ')[0]);

/** Counts the removals its hook saw. */
class HookedFolderRepository extends TypeormEntityRepository<FolderEntity> {
    static removed: string[] = [];

    static entities: FolderEntity[] = [];

    static managers: EntityManager[] = [];

    constructor(repository: Repository<FolderEntity>) {
        super(repository, {
            alias: 'folder',
            target: FolderEntity,
            entity: 'folder',
        });
    }

    protected override async beforeRemove(entity: FolderEntity, manager: EntityManager): Promise<void> {
        HookedFolderRepository.removed.push(entity.id);
        HookedFolderRepository.entities.push(entity);
        HookedFolderRepository.managers.push(manager);
    }
}

/** A class `withManager` can not build. */
class NamedFolderRepository extends FolderRepository {
    readonly label: string;

    constructor(repository: Repository<FolderEntity>, label: string) {
        super(repository);

        this.label = label;
    }
}

describe.each<[string, EntityRepositoryByIdOptions | undefined]>([
    ['with the entity loaded', undefined],
    ['in one statement', { load: false }],
])('removeById %s', (_title, options) => {
    const isLoading = options?.load !== false;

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
        HookedFolderRepository.entities = [];
        HookedFolderRepository.managers = [];
    });

    afterEach(async () => {
        await dataSource.destroy();
    });

    it.runIf(isLoading)('should read the row under a lock and remove it in one transaction', async () => {
        const { id } = await folders.insert(folders.create({ name: 'inbox' }));
        const begin = databaseType === 'better-sqlite3' ? 'BEGIN' : 'START';

        statements.length = 0;

        expect(await folders.removeById(id)).toBe(true);

        const verbs = readVerbs(statements);

        expect(verbs.slice(0, 2)).toEqual([begin, 'SELECT']);
        expect(verbs.at(-1)).toEqual('COMMIT');
        expect(verbs.filter((verb) => verb === 'DELETE')).toHaveLength(1);
        expect(verbs.filter((verb) => verb === 'COMMIT')).toHaveLength(1);

        if (hasRowLocks) {
            expect(statements[1]).toMatch(/FOR UPDATE$/);
        }

        statements.length = 0;

        expect(await folders.removeById(id)).toBe(false);
        // postgres is asked whether a statement aborted the transaction
        expect(readVerbs(statements).filter((_verb, index) => databaseType !== 'postgres' || index !== 2))
            .toEqual([begin, 'SELECT', 'COMMIT']);
    });

    it.runIf(isLoading)('should run the hook of a removal with the entity, in the transaction of the removal', async () => {
        const hooked = new HookedFolderRepository(dataSource.getRepository(FolderEntity));
        const { id } = await hooked.insert(hooked.create({ name: 'inbox' }));

        expect(await hooked.removeById(randomUUID())).toBe(false);
        expect(HookedFolderRepository.removed).toEqual([]);

        expect(await hooked.removeById(id)).toBe(true);

        expect(HookedFolderRepository.removed).toEqual([id]);
        expect(HookedFolderRepository.entities[0]).toBeInstanceOf(FolderEntity);
        expect(HookedFolderRepository.entities[0]).toMatchObject({ name: 'inbox' });
        expect(HookedFolderRepository.managers[0]).not.toBe(dataSource.manager);
        expect(await hooked.findManyBy({})).toEqual([]);
    });

    it.runIf(isLoading)('should keep the row when the hook throws', async () => {
        const error = new Error('foo');

        class RefusingFolderRepository extends FolderRepository {
            protected override async beforeRemove(): Promise<void> {
                throw error;
            }
        }

        const refusing = new RefusingFolderRepository(dataSource.getRepository(FolderEntity));
        const folder = await refusing.insert(refusing.create({ name: 'inbox' }));

        await expect(refusing.removeById(folder.id)).rejects.toBe(error);
        expect(await refusing.findManyBy({})).toEqual([folder]);
    });

    it('should hand a subscriber the entity and the stored one only when it loads the entity', async () => {
        const events: [string, RemoveEvent<FolderEntity>][] = [];
        const transactions: boolean[] = [];

        dataSource.subscribers.push({
            listenTo: () => FolderEntity,
            beforeRemove: (event: RemoveEvent<FolderEntity>) => {
                events.push(['before', { ...event, entity: event.entity && { ...event.entity } }]);
            },
            afterRemove: (event: RemoveEvent<FolderEntity>) => {
                events.push(['after', event]);
                transactions.push(event.queryRunner.isTransactionActive);
            },
        });

        const { id } = await folders.insert(folders.create({ name: 'inbox' }));

        expect(await folders.removeById(id, options)).toBe(true);
        expect(events.map(([name]) => name)).toEqual(['before', 'after']);

        const [, before] = events[0]!;
        const [, after] = events[1]!;

        if (isLoading) {
            expect(before.entity).toMatchObject({ id, name: 'inbox' });
            expect(before.databaseEntity).toMatchObject({ id, name: 'inbox' });
            expect(before.entityId).toEqual(id);
            expect(after.entity).toBeInstanceOf(FolderEntity);
            expect(after.databaseEntity).toMatchObject({ id, name: 'inbox' });
            expect(after.entity).toMatchObject({ id, name: 'inbox' });
            expect(transactions).toEqual([true]);
        } else {
            expect(before.entity).toBeUndefined();
            expect(after.entity).toBeUndefined();
            expect(after.databaseEntity).toBeUndefined();
        }
    });

    it('should answer true to one of the callers that remove the same row, and run the hook once', async () => {
        const hooked = new HookedFolderRepository(dataSource.getRepository(FolderEntity));
        const { id } = await hooked.insert(hooked.create({ name: 'inbox' }));
        const other = await hooked.insert(hooked.create({ name: 'outbox' }));

        const results = await Promise.all([
            hooked.removeById(id, options),
            hooked.removeById(id, options),
            hooked.removeById(id, options),
        ]);

        expect(results.filter((result) => result)).toHaveLength(1);
        expect(HookedFolderRepository.removed).toEqual(isLoading ? [id] : []);
        expect(await hooked.findManyBy({})).toEqual([other]);
    });

    it.runIf(isLoading)('should run on the repository of a transaction, and remove nothing after its rollback', async () => {
        const hooked = new HookedFolderRepository(dataSource.getRepository(FolderEntity));
        const folder = await hooked.insert(hooked.create({ name: 'inbox' }));
        const error = new Error('foo');
        let bound: EntityManager | undefined;

        statements.length = 0;

        await expect(hooked.transaction(async (repository) => {
            bound = (repository as unknown as { repository: Repository<FolderEntity> }).repository.manager;

            expect(await repository.removeById(folder.id)).toBe(true);
            expect(await repository.findOneById(folder.id)).toBeNull();

            throw error;
        }, { lock: 'none' })).rejects.toBe(error);

        expect(HookedFolderRepository.managers).toEqual([bound]);
        // joined: no transaction of its own
        expect(readVerbs(statements).filter((verb) => verb === 'ROLLBACK')).toHaveLength(1);
        expect(readVerbs(statements)).not.toContain('COMMIT');
        expect(readVerbs(statements)).not.toContain('SAVEPOINT');
        expect(await hooked.findManyBy({})).toEqual([folder]);
    });

    it('should need withManager for a class it can not build only when it loads the entity', async () => {
        const named = new NamedFolderRepository(dataSource.getRepository(FolderEntity), 'foo');
        const folder = await named.insert(named.create({ name: 'inbox' }));

        if (isLoading) {
            await expect(named.removeById(folder.id, options)).rejects.toThrow(/has to override withManager/);
            expect(await named.findManyBy({})).toEqual([folder]);
        } else {
            expect(await named.removeById(folder.id, options)).toBe(true);
        }
    });

    it.runIf(!isLoading)('should run one delete and nothing else', async () => {
        const { id } = await folders.insert(folders.create({ name: 'inbox' }));

        statements.length = 0;

        expect(await folders.removeById(id, options)).toBe(true);
        expect(await folders.removeById(id, options)).toBe(false);
        expect(statements.map((statement) => statement.split(' ')[0])).toEqual(['DELETE', 'DELETE']);
    });

    it('should run nothing for an id no row can have', async () => {
        await folders.insert(folders.create({ name: 'inbox' }));

        statements.length = 0;

        expect(await folders.removeById('foo', options)).toBe(false);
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

        await expect(folders.removeById(id as never, options)).rejects.toBeInstanceOf(TypeError);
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

        expect(await drafts.removeById(first.id, options)).toBe(true);
        expect(await rows.count({ withDeleted: true })).toBe(1);

        await drafts.remove(second);

        expect(await rows.count({ withDeleted: true })).toBe(0);
    });

    it.runIf(!isLoading)('should not run the hook of a removal', async () => {
        const hooked = new HookedFolderRepository(dataSource.getRepository(FolderEntity));
        const first = await hooked.insert(hooked.create({ name: 'inbox' }));
        const second = await hooked.insert(hooked.create({ name: 'outbox' }));

        expect(await hooked.removeById(first.id, options)).toBe(true);
        expect(HookedFolderRepository.removed).toEqual([]);

        await hooked.remove(second);

        expect(HookedFolderRepository.removed).toEqual([second.id]);
        expect(await hooked.findManyBy({})).toEqual([]);
    });

    it('should answer the removal of a row that is still referred to with a relation error', async () => {
        const folder = await folders.insert(folders.create({ name: 'inbox' }));
        const document = await documents.insert(documents.create({ name: 'foo', folderId: folder.id }));

        const error = await folders.removeById(folder.id, options).catch((e: unknown) => e);

        expect(error).toBeInstanceOf(EntityRelationError);
        expect((error as EntityRelationError).message).toEqual(expect.stringContaining('folder'));
        expect(isDatabaseForeignKeyViolationError((error as EntityRelationError).cause)).toBe(true);
        expect(await folders.findOneById(folder.id)).not.toBeNull();

        expect(await documents.removeById(document.id, options)).toBe(true);
        expect(await folders.removeById(folder.id, options)).toBe(true);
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

            expect(await accounts.removeById(first.id, options)).toBe(true);
            expect(readVerbs(statements).filter((verb) => verb === 'DELETE')).toEqual(['DELETE']);
            expect(readVerbs(statements)).toHaveLength(isLoading ? readVerbs(statements).length : 1);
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

            expect(await attributes.removeById(internal!.id, options)).toBe(false);
            expect(await attributes.removeById(randomUUID(), options)).toBe(false);
            expect(await attributes.removeById(custom!.id, options)).toBe(true);
            expect(await attributes.removeById(custom!.id, options)).toBe(false);
            expect(readVerbs(statements).filter((verb) => verb === 'DELETE'))
                .toEqual(isLoading ? ['DELETE'] : ['DELETE', 'DELETE', 'DELETE', 'DELETE']);

            expect((await readAttributeRows(dataSource, accountId)).map((row) => row.name)).toEqual(['locale']);
        });
    });
});
