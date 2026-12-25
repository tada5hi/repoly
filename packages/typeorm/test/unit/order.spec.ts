/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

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
import { FolderEntity } from '../data/folder';
import { createTestDataSource } from '../data-source';

describe('findManyBy with an order', () => {
    let dataSource: DataSource;
    let documents: DocumentRepository;
    let accounts: AccountRepository;
    let attributes: AccountAttributeRepository;

    beforeEach(async () => {
        dataSource = await createTestDataSource([FolderEntity, DocumentEntity, AccountEntity, AccountAttributeEntity]);
        documents = new DocumentRepository(dataSource.getRepository(DocumentEntity));
        accounts = new AccountRepository(dataSource.getRepository(AccountEntity));
        attributes = new AccountAttributeRepository(dataSource.getRepository(AccountAttributeEntity));
    });

    afterEach(async () => {
        await dataSource.destroy();
    });

    it('should order by a number as a number', async () => {
        await documents.insert(documents.create({ name: 'a', position: 10 }));
        await documents.insert(documents.create({ name: 'b', position: 9 }));
        await documents.insert(documents.create({ name: 'c', position: 100 }));

        const rows = await documents.findManyBy({}, { order: { position: 'DESC' } });

        expect(rows.map((row) => row.position)).toEqual([100, 10, 9]);
    });

    it('should order by the reference value of a relation, and load no relation for it', async () => {
        const folder = await dataSource.getRepository(FolderEntity).save({ name: 'inbox' });

        await documents.insert(documents.create({ name: 'a', folderId: folder.id }));

        const rows = await documents.findManyBy({}, { order: { folderId: 'ASC', name: 'ASC' } });

        expect(rows).toHaveLength(1);
        expect(rows[0]?.folder).toBeUndefined();
    });

    it.each([
        ['a relation with a property for its reference value', { folder: 'ASC' }],
        ['a relation without one', { archive: 'ASC' }],
        ['the column of a relation', { archiveId: 'ASC' }],
        ['a column by its database name', { 'document.name': 'ASC' }],
    ])('should refuse %s', async (_name, order) => {
        await expect(documents.findManyBy({}, { order: order as never })).rejects.toBeInstanceOf(TypeError);
    });

    it.each([
        ['a property of the attribute store', { locale: 'ASC' }],
        ['the map of the attribute store', { attributes: 'ASC' }],
        ['an embedded object', { contact: 'ASC' }],
        ['a column of an embedded object', { 'contact.email': 'ASC' }],
    ])('should refuse %s', async (_name, order) => {
        await expect(accounts.findManyBy({}, { order: order as never })).rejects.toBeInstanceOf(TypeError);
    });

    it('should order the rows of an attribute repository, the custom ones alone', async () => {
        const { id: accountId } = await accounts.insert(accounts.create({ name: 'foo', locale: 'de' }));

        await attributes.save(attributes.create({
            accountId, 
            name: 'b', 
            value: 1,
        }));
        await attributes.save(attributes.create({
            accountId, 
            name: 'c', 
            value: 'x',
        }));
        await attributes.save(attributes.create({
            accountId, 
            name: 'a', 
            value: true,
        }));

        const rows = await attributes.findManyBy({ accountId }, { order: { name: 'DESC' } });

        expect(rows.map((row) => [row.name, row.value])).toEqual([['c', 'x'], ['b', 1], ['a', true]]);
    });
});
