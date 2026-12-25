/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

/* eslint-disable max-classes-per-file */

import { randomUUID } from 'node:crypto';
import type { EntityRepositoryByIdOptions } from 'repoly';
import { EntityConflictError, EntityNotFoundError, EntityRelationError } from 'repoly';
import type {
    DataSource,
    LoadEvent,
    Repository,
    UpdateEvent,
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
import { hashAttributeValue } from '../../src';
import { readAttributeRows, readAttributeValues } from '../attribute';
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
import { isRowLocked } from '../lock';

const ENTITIES = [FolderEntity, DocumentEntity, AccountEntity, AccountAttributeEntity, LabelEntity, DraftEntity];

const hasRowLocks = databaseType !== 'better-sqlite3';

/** The first word of each statement. */
const readVerbs = (statements: string[]) => statements.map((statement) => statement.split(' ')[0]);

/** Removes the row of the entity before it is written, as another flow of the transaction would. */
class RacingFolderRepository extends FolderRepository {
    protected override async saveRow(entity: FolderEntity): Promise<FolderEntity> {
        await this.repository.delete({ id: entity.id });

        return super.saveRow(entity);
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
])('updateById %s', (_title, options) => {
    const isLoading = options?.load !== false;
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
                await repository.updateById(id, { name: 'outbox' }, options),
                await repository.updateById(id, {}, options),
            ];
        });

        expect(output).toEqual([false, false]);
    });

    it.runIf(databaseType === 'mysql')('should update in a transaction a row stored after its snapshot', async () => {
        const output = await folders.transaction(async (repository) => {
            // REPEATABLE READ: the first plain read fixes what later plain reads see
            await repository.findManyBy({});

            // on another connection
            const { identifiers: [stored] } = await dataSource.getRepository(FolderEntity).insert({ name: 'inbox' });
            const { identifiers: [missed] } = await dataSource.getRepository(FolderEntity).insert({ name: 'inbox' });

            await dataSource.getRepository(FolderEntity).delete({ id: missed!.id });

            return [
                stored!.id,
                await repository.updateById(stored!.id, { name: 'outbox' }, options),
                await repository.updateById(missed!.id, { name: 'outbox' }, options),
            ];
        });

        expect(output.slice(1)).toEqual([true, false]);
        expect(await dataSource.getRepository(FolderEntity).find()).toMatchObject([{ id: output[0], name: 'outbox' }]);
    });

    it('should answer whether the row exists for a patch without a defined property in a transaction', async () => {
        const { id } = await folders.insert(folders.create({ name: 'inbox' }));

        const output = await folders.transaction(async (repository) => [
            await repository.updateById(id, {}, options),
            await repository.updateById(id, { name: undefined }, options),
            await repository.updateById(randomUUID(), {}, options),
            await repository.updateById(randomUUID(), { name: undefined }, options),
        ], { lock: 'none' });

        expect(output).toEqual([true, true, false, false]);
        expect((await folders.findOneById(id))?.name).toEqual('inbox');
    });

    it.runIf(!isLoading)('should run one update and nothing else', async () => {
        const { id } = await documents.insert(documents.create({ name: 'foo' }));

        statements.length = 0;

        expect(await documents.updateById(id, { name: 'bar', note: null }, options)).toBe(true);
        expect(statements).toHaveLength(1);
        expect(statements[0]).toMatch(/^UPDATE /);

        statements.length = 0;

        expect(await documents.updateById(randomUUID(), { name: 'baz' }, options)).toBe(false);
        // mysql may count changed rows: an update that reports none is followed by a read
        expect(statements.map((statement) => statement.split(' ')[0]))
            .toEqual(databaseType === 'mysql' ? ['UPDATE', 'SELECT'] : ['UPDATE']);
    });

    it.runIf(isLoading)('should read the row under a lock and write it in one transaction', async () => {
        const { id } = await documents.insert(documents.create({ name: 'foo' }));

        statements.length = 0;

        expect(await documents.updateById(id, { name: 'bar', note: null })).toBe(true);

        const verbs = readVerbs(statements);

        expect(verbs.slice(0, 2)).toEqual([databaseType === 'better-sqlite3' ? 'BEGIN' : 'START', 'SELECT']);
        expect(verbs.at(-1)).toEqual('COMMIT');
        expect(verbs.filter((verb) => verb === 'UPDATE')).toHaveLength(1);
        expect(verbs).not.toContain('INSERT');
        expect(verbs.filter((verb) => verb === 'COMMIT')).toHaveLength(1);

        if (hasRowLocks) {
            expect(statements[1]).toMatch(/FOR (NO KEY )?UPDATE$/);
        }

        expect(await documents.findOneById(id)).toMatchObject({ name: 'bar', note: null });
    });

    it.runIf(isLoading)('should read and write nothing else for an id no row has', async () => {
        const document = await documents.insert(documents.create({ name: 'foo' }));

        statements.length = 0;

        expect(await documents.updateById(randomUUID(), { name: 'baz' })).toBe(false);
        // postgres is asked whether a statement aborted the transaction
        expect(readVerbs(statements).filter((_verb, index) => databaseType !== 'postgres' || index !== 2))
            .toEqual([databaseType === 'better-sqlite3' ? 'BEGIN' : 'START', 'SELECT', 'COMMIT']);
        expect(await documents.findManyBy({})).toEqual([document]);
    });

    it.runIf(isLoading)('should write nothing for a row that holds the values already', async () => {
        const { id } = await documents.insert(documents.create({ name: 'foo' }));

        statements.length = 0;

        expect(await documents.updateById(id, { name: 'foo' })).toBe(true);
        expect(readVerbs(statements)).not.toContain('UPDATE');
    });

    it.runIf(isLoading)('should hand a subscriber the entity and the stored one', async () => {
        const events: UpdateEvent<DocumentEntity>[] = [];
        const transactions: boolean[] = [];

        dataSource.subscribers.push({
            listenTo: () => DocumentEntity,
            afterUpdate: (event: UpdateEvent<DocumentEntity>) => {
                events.push(event);
                transactions.push(event.queryRunner.isTransactionActive);
            },
        });

        const { id } = await documents.insert(documents.create({ name: 'foo' }));

        expect(await documents.updateById(id, { name: 'bar' })).toBe(true);

        expect(events).toHaveLength(1);
        expect(events[0]!.entity).toBeInstanceOf(DocumentEntity);
        expect(events[0]!.entity).toMatchObject({ id, name: 'bar' });
        expect(events[0]!.databaseEntity).toMatchObject({ id, name: 'foo' });
        expect(events[0]!.updatedColumns.map((column) => column.propertyName)).toEqual(['name']);
        expect(transactions).toEqual([true]);
    });

    it.runIf(!isLoading)('should hand a subscriber no stored entity', async () => {
        const events: UpdateEvent<DocumentEntity>[] = [];

        dataSource.subscribers.push({
            listenTo: () => DocumentEntity,
            afterUpdate: (event: UpdateEvent<DocumentEntity>) => {
                events.push(event);
            },
        });

        const { id } = await documents.insert(documents.create({ name: 'foo' }));

        expect(await documents.updateById(id, { name: 'bar' }, options)).toBe(true);
        expect(events.map((event) => event.databaseEntity)).toEqual([undefined]);
        expect(events[0]!.entity).not.toBeInstanceOf(DocumentEntity);
    });

    it.runIf(isLoading)('should not insert a row that is removed between its read and its write', async () => {
        const racing = new RacingFolderRepository(dataSource.getRepository(FolderEntity));
        const { id } = await racing.insert(racing.create({ name: 'inbox' }));

        statements.length = 0;

        expect(await racing.updateById(id, { name: 'outbox' })).toBe(false);
        expect(readVerbs(statements)).not.toContain('INSERT');
        expect(await dataSource.getRepository(FolderEntity).count()).toBe(0);

        // the guard is gone with the call: the same id can be stored again
        await racing.insert(racing.create({ id, name: 'inbox' }));

        expect(await dataSource.getRepository(FolderEntity).count()).toBe(1);
    });

    it.runIf(isLoading)('should run on the repository of a transaction, and write nothing after its rollback', async () => {
        const { id } = await folders.insert(folders.create({ name: 'inbox' }));
        const error = new Error('foo');

        statements.length = 0;

        await expect(folders.transaction(async (repository) => {
            expect(await repository.updateById(id, { name: 'outbox' })).toBe(true);
            expect((await repository.findOneById(id))?.name).toEqual('outbox');

            throw error;
        }, { lock: 'none' })).rejects.toBe(error);

        // joined: no transaction of its own
        expect(readVerbs(statements).filter((verb) => verb === 'ROLLBACK')).toHaveLength(1);
        expect(readVerbs(statements)).not.toContain('COMMIT');
        expect(readVerbs(statements)).not.toContain('SAVEPOINT');
        expect((await folders.findOneById(id))?.name).toEqual('inbox');
    });

    it.runIf(isLoading && hasRowLocks)('should hold the lock of the row until the transaction ends', async () => {
        const { id } = await folders.insert(folders.create({ name: 'inbox' }));

        await folders.transaction(async (repository) => {
            expect(await repository.updateById(id, { name: 'inbox' })).toBe(true);
            // nothing was written: the lock is the one of the read
            expect(await isRowLocked(dataSource, FolderEntity, id)).toBe(true);
        }, { lock: 'none' });

        expect(await isRowLocked(dataSource, FolderEntity, id)).toBe(false);
    });

    it('should answer a taken unique key with a conflict', async () => {
        const accountsA = await accounts.insert(accounts.create({ name: 'foo', locale: 'de' }));
        const { id } = await accounts.insert(accounts.create({ name: 'bar', locale: 'de' }));

        await expect(accounts.updateById(id, { name: accountsA.name }, options)).rejects.toBeInstanceOf(EntityConflictError);
        expect((await accounts.findOneById(id))?.name).toEqual('bar');
    });

    it('should need withManager for a class it can not build only when it loads the entity', async () => {
        const named = new NamedFolderRepository(dataSource.getRepository(FolderEntity), 'foo');
        const { id } = await named.insert(named.create({ name: 'inbox' }));

        if (isLoading) {
            await expect(named.updateById(id, { name: 'outbox' }, options)).rejects.toThrow(/has to override withManager/);
            expect((await named.findOneById(id))?.name).toEqual('inbox');
        } else {
            expect(await named.updateById(id, { name: 'outbox' }, options)).toBe(true);
        }
    });

    it('should run one read for a patch without a defined property, and nothing for an id no row can have', async () => {
        const { id } = await documents.insert(documents.create({ name: 'foo' }));

        statements.length = 0;

        expect(await documents.updateById(id, { name: undefined }, options)).toBe(true);
        expect(statements).toHaveLength(1);
        expect(statements[0]).toMatch(/^SELECT /);

        statements.length = 0;

        expect(await documents.updateById('foo', { name: 'bar' }, options)).toBe(false);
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

        await expect(documents.updateById(id as never, { name: 'bar' }, options)).rejects.toBeInstanceOf(TypeError);
        await expect(documents.updateById(id as never, {}, options)).rejects.toBeInstanceOf(TypeError);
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

            expect(await drafts.updateById(id, { name: 'bar' }, options)).toBe(true);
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

            await expect(drafts.updateById(id, { name: 'bar', ...patch } as never, options)).rejects.toBeInstanceOf(TypeError);
            expect(statements).toHaveLength(0);
            expect(await readDraft(id)).toMatchObject({ name: 'foo', version: 1 });
        });

        it('should answer false for a soft-deleted row and write nothing, as the reads do', async () => {
            const { id } = await drafts.insert(drafts.create({ name: 'foo' }));

            await dataSource.getRepository(DraftEntity).softDelete({ id });

            const stored = await readDraft(id);

            expect(stored?.deletedAt).toBeInstanceOf(Date);
            expect(await drafts.findOneById(id)).toBeNull();

            expect(await drafts.updateById(id, { name: 'bar' }, options)).toBe(false);
            expect(await drafts.updateById(id, {}, options)).toBe(false);
            expect(await readDraft(id)).toEqual(stored);
        });
    });

    it('should set the update date as the database does for an update', async () => {
        const { id } = await documents.insert(documents.create({ name: 'foo', updatedAt: new Date(0) }));

        expect((await documents.findOneById(id))?.updatedAt.getFullYear()).toBe(new Date(0).getFullYear());

        await documents.updateById(id, { position: 2 }, options);

        const document = await documents.findOneById(id);

        expect(document?.position).toBe(2);
        expect(Date.now() - document!.updatedAt.getTime()).toBeLessThan(24 * 60 * 60 * 1000);
    });

    it('should store a value in the form of its column', async () => {
        const labels = dataSource.getRepository(LabelEntity);
        const { id } = await labels.save({ text: 'old' });

        class LabelRepository extends DocumentRepository {
            constructor(repository: Repository<LabelEntity> = labels) {
                super(repository as never);
                this.options = {
                    alias: 'label',
                    target: LabelEntity,
                    entity: 'label',
                };
            }
        }

        expect(await new LabelRepository(labels).updateById(id, { text: 'new' } as never, options)).toBe(true);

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

        await expect(documents.updateById(id, patch as never, options)).rejects.toBeInstanceOf(TypeError);
        expect(statements).toHaveLength(0);
    });

    it('should answer a reference to nothing with a relation error', async () => {
        const folder = await folders.save(folders.create({ name: 'inbox' }));
        const { id } = await documents.insert(documents.create({ name: 'foo' }));

        const error = await documents.updateById(id, { folderId: randomUUID() }, options).catch((e: unknown) => e);

        expect(error).toBeInstanceOf(EntityRelationError);
        expect(isDatabaseForeignKeyViolationError((error as EntityRelationError).cause)).toBe(true);
        expect((await documents.findOneById(id))?.folderId).toBeNull();

        expect(await documents.updateById(id, { folderId: folder.id }, options)).toBe(true);
        expect((await documents.findOneById(id))?.folderId).toEqual(folder.id);
    });

    describe('attribute store', () => {
        it('should update the columns of the parent and leave its attribute rows', async () => {
            const { id } = await accounts.insert(accounts.create({
                name: 'foo',
                locale: 'de',
                attributes: { department: 'it' },
            }));

            expect(await accounts.updateById(id, { name: 'bar', tenantId: 'a' }, options)).toBe(true);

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

            await expect(accounts.updateById(id, patch as never, options)).rejects.toBeInstanceOf(TypeError);
            expect((await accounts.findOneById(id))?.locale).toEqual('de');
        });

        it('should update an attribute row through its save alone', async () => {
            const attributes = new AccountAttributeRepository(dataSource.getRepository(AccountAttributeEntity));
            const { id: accountId } = await accounts.insert(accounts.create({ name: 'foo', locale: 'de' }));
            const { id } = await attributes.save(attributes.create({
                accountId,
                name: 'department',
                value: 'it',
            }));

            if (!isLoading) {
                await expect(attributes.updateById(id, { value: 'hr' }, options)).rejects.toBeInstanceOf(TypeError);
                expect((await attributes.findOneById(id))?.value).toEqual('it');

                return;
            }

            expect(await attributes.updateById(id, { value: 5 }, options)).toBe(true);
            expect(await attributes.findOneById(id)).toMatchObject({
                accountId,
                name: 'department',
                value: 5,
                valueType: 'number',
            });
            expect(await readAttributeValues(dataSource, accountId)).toEqual({ department: '5', locale: 'de' });

            expect(await attributes.updateById(id, {}, options)).toBe(true);
            expect(await attributes.updateById(id, { name: 'team' }, options)).toBe(true);
            expect(await readAttributeValues(dataSource, accountId)).toEqual({ team: '5', locale: 'de' });
        });

        // with row locks no other flow removes the row, and the throw would undo a removal of the transaction itself
        it.runIf(isLoading && !hasRowLocks)('should not insert an attribute row that is removed between its read and its write', async () => {
            const rows = dataSource.getRepository(AccountAttributeEntity);
            const attributes = new AccountAttributeRepository(rows);
            const { id: accountId } = await accounts.insert(accounts.create({ name: 'foo', locale: 'de' }));
            const { id } = await attributes.save(attributes.create({
                accountId,
                name: 'department',
                value: 'it',
            }));
            let isRacing = true;

            dataSource.subscribers.push({
                listenTo: () => AccountAttributeEntity,
                // the read of the stored row: another flow removes the row after it
                async afterLoad(_entity: AccountAttributeEntity, event?: LoadEvent<AccountAttributeEntity>) {
                    if (!isRacing) {
                        return;
                    }

                    isRacing = false;
                    await event!.manager.delete(AccountAttributeEntity, { id });
                },
            });

            statements.length = 0;

            // the parent is named: the row is read once, in the transaction of the write
            expect(await attributes.updateById(id, { accountId, value: 'hr' })).toBe(false);
            expect(isRacing).toBe(false);
            expect(readVerbs(statements)).not.toContain('INSERT');
            expect(await rows.countBy({ id })).toBe(0);

            // a row of that id is stored again by a write that inserts
            await attributes.insert(attributes.create({
                id,
                accountId,
                name: 'department',
                value: 'it',
            }));

            expect(await rows.countBy({ id })).toBe(1);
        });

        describe.runIf(databaseType === 'mysql' && isLoading).each([
            ['without the parent', false],
            ['with the parent', true],
        ])('attribute rows stored after the snapshot of a transaction, %s', (_name, hasParent) => {
            let attributes: AccountAttributeRepository;
            let accountId: string;

            /** On another connection than the transaction: a row, a removed one and an internal one. */
            const storeRows = async () => {
                const rows = dataSource.getRepository(AccountAttributeEntity);
                const stored = await attributes.save(attributes.create({
                    accountId,
                    name: 'department',
                    value: 'it',
                }));
                const missed = await attributes.save(attributes.create({
                    accountId,
                    name: 'team',
                    value: 'a',
                }));

                await rows.delete({ id: missed.id });

                const other = await accounts.insert(accounts.create({ name: 'bar', locale: 'en' }));
                const internal = await rows.findOneByOrFail({ accountId: other.id, name: 'locale' });

                return {
                    stored,
                    missed,
                    internal,
                };
            };

            beforeEach(async () => {
                attributes = new AccountAttributeRepository(dataSource.getRepository(AccountAttributeEntity));
                ({ id: accountId } = await accounts.insert(accounts.create({ name: 'foo', locale: 'de' })));
            });

            it('should update the row, and neither a removed nor an internal one', async () => {
                const parent = hasParent ? { accountId } : {};

                const output = await attributes.transaction(async (repository) => {
                    // REPEATABLE READ: the first plain read fixes what later plain reads see
                    await repository.findManyBy({});

                    const {
                        stored, 
                        missed, 
                        internal, 
                    } = await storeRows();

                    return [
                        // the value it holds: nothing to write
                        await repository.updateById(stored.id, { ...parent, value: 'it' }),
                        await repository.updateById(stored.id, { ...parent, value: 5 }),
                        await repository.updateById(stored.id, { ...parent, name: 'unit' }),
                        await repository.updateById(missed.id, { ...parent, value: 5 }),
                        await repository.updateById(internal.id, { ...parent, value: 'fr' }),
                        // to another parent
                        internal.accountId,
                        !hasParent || await repository.updateById(stored.id, { accountId: internal.accountId }),
                    ];
                });
                const parentId = hasParent ? output[5] as string : accountId;

                expect(output.slice(0, 5)).toEqual([true, true, true, false, false]);
                expect(output[6]).toBe(true);
                expect(await readAttributeRows(dataSource, parentId, 'custom')).toMatchObject([{
                    accountId: parentId,
                    name: 'unit',
                    value: '5',
                    valueType: 'number',
                    valueHash: hashAttributeValue('5'),
                }]);
                expect(await dataSource.getRepository(AccountAttributeEntity).countBy({ name: 'locale', value: 'fr' })).toBe(0);
            });

            it('should save the row and answer the stored one, and refuse a removed and an internal one', async () => {
                const parent = hasParent ? { accountId } : {};

                const output = await attributes.transaction(async (repository) => {
                    await repository.findManyBy({});

                    const {
                        stored, 
                        missed, 
                        internal, 
                    } = await storeRows();

                    await expect(repository.save(repository.create({
                        ...parent,
                        id: missed.id,
                        value: 5,
                    }))).rejects.toBeInstanceOf(EntityNotFoundError);
                    await expect(repository.save(repository.create({
                        ...parent,
                        id: internal.id,
                        value: 'fr',
                    }))).rejects.toBeInstanceOf(EntityNotFoundError);

                    return repository.save(repository.create({
                        ...parent,
                        id: stored.id,
                        value: 5,
                    }));
                });

                expect(output).toMatchObject({
                    accountId,
                    name: 'department',
                    value: 5,
                    valueType: 'number',
                });
                expect(await readAttributeValues(dataSource, accountId, 'custom')).toEqual({ department: '5' });
            });
        });

        it.runIf(isLoading)('should update no internal attribute row, insert none and refuse what the write sets itself', async () => {
            const attributes = new AccountAttributeRepository(dataSource.getRepository(AccountAttributeEntity));
            const { id: accountId } = await accounts.insert(accounts.create({
                name: 'foo',
                locale: 'de',
                attributes: { department: 'it' },
            }));
            const rows = await dataSource.getRepository(AccountAttributeEntity).findBy({ accountId });
            const internal = rows.find((row) => row.name === 'locale')!;
            const custom = rows.find((row) => row.name === 'department')!;

            expect(await attributes.updateById(internal.id, { value: 'en' })).toBe(false);
            expect(await attributes.updateById(internal.id, {})).toBe(false);
            expect(await attributes.updateById(randomUUID(), { value: 'en' })).toBe(false);

            for (const patch of [{ kind: 'internal' }, { valueType: 'number' }, { valueHash: 'foo' }]) {
                await expect(attributes.updateById(custom.id, { value: 'hr', ...patch } as never))
                    .rejects.toBeInstanceOf(TypeError);
            }

            expect(await dataSource.getRepository(AccountAttributeEntity).countBy({ accountId })).toBe(2);
            expect(await readAttributeValues(dataSource, accountId)).toEqual({ department: 'it', locale: 'de' });
        });
    });

    describe.runIf(databaseType === 'mysql' && !isLoading)('a driver that counts changed rows', () => {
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

            expect(await repository.updateById(id, { name: 'inbox' }, options)).toBe(true);
            expect(statements.map((statement) => statement.split(' ')[0])).toEqual(['UPDATE', 'SELECT']);

            expect(await repository.updateById(randomUUID(), { name: 'inbox' }, options)).toBe(false);

            statements.length = 0;

            expect(await repository.updateById(id, { name: 'outbox' }, options)).toBe(true);
            expect(statements).toHaveLength(1);
        });
    });
});
