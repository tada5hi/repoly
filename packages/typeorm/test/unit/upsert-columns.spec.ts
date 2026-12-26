/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import { EntityConflictError } from 'repoly';
import type { DataSource, EntityTarget, ObjectLiteral } from 'typeorm';
import {
    afterEach,
    beforeEach,
    describe,
    expect,
    it,
} from 'vitest';
import { AccountEntity } from '../data/account';
import { AccountAttributeEntity } from '../data/account-attribute';
import { BusEntity } from '../data/bus';
import { CarEntity } from '../data/car';
import { DocumentEntity } from '../data/document';
import { FolderEntity } from '../data/folder';
import { ItemRepository } from '../data/item-repository';
import { ProductEntity } from '../data/product';
import { ReviewEntity } from '../data/review';
import { VehicleEntity } from '../data/vehicle';
import { createTestDataSource, databaseType, recordStatements } from '../data-source';
import { waitForBlockedStatement } from '../lock';

/** An override keeps the one statement of postgres away: the row is read and written. */
class ReadingRepository<T extends ObjectLiteral> extends ItemRepository<T> {
    protected override async saveRow(entity: T): Promise<T> {
        return super.saveRow(entity);
    }
}

const origin = 'import';
const isServer = databaseType !== 'better-sqlite3';

describe.each([
    ['one statement where the database has it', ItemRepository],
    ['a read and a write', ReadingRepository],
])('repository/module: upsert by %s', (_name, Repository) => {
    let dataSource: DataSource;
    let products: ItemRepository<ProductEntity>;

    const by = ['name', 'market'] as (keyof ProductEntity & string)[];
    const createRepository = <T extends ObjectLiteral>(target: EntityTarget<T>) => new Repository<T>(dataSource.getRepository(target));

    beforeEach(async () => {
        dataSource = await createTestDataSource([
            ProductEntity,
            ReviewEntity,
            VehicleEntity,
            CarEntity,
            BusEntity,
            DocumentEntity,
            FolderEntity,
            AccountEntity,
            AccountAttributeEntity,
        ]);
        products = createRepository(ProductEntity);
    });

    afterEach(async () => {
        await dataSource.destroy();
    });

    it('should answer the values as a read does', async () => {
        const data = {
            origin,
            name: 'a',
            market: 'eu',
            code: 's',
            details: { x: [1, { y: 2 }] },
            tags: ['a', 'b'],
            releasedOn: '2020-01-02',
            isActive: false,
            stock: 7,
        };

        for (const stock of [7, 8]) {
            const answered = await products.upsert(products.create({ ...data, stock }), { by });

            expect(answered).toMatchObject({ ...data, stock });
            expect(answered).toEqual(await products.findOneBy({ name: 'a' }));
        }
    });

    it('should give a replaced row the defaults of a new one', async () => {
        await products.upsert(products.create({
            origin,
            name: 'a',
            code: 's',
            details: { x: 1 },
            isActive: false,
            stock: 7,
        }), { by });

        const replaced = await products.upsert(products.create({ origin, name: 'a' }), { by });
        const fresh = await products.upsert(products.create({ origin, name: 'b' }), { by });

        expect(replaced).toEqual({
            ...fresh, 
            id: replaced.id, 
            name: 'a', 
        });
        expect(replaced).toMatchObject({
            code: 'none', 
            isActive: true, 
            stock: 3, 
        });
        expect(await dataSource.query('SELECT DISTINCT code FROM product')).toEqual([{ code: 'enc:none' }]);
    });

    it('should read a property the key leaves out as its default', async () => {
        const first = await products.upsert(products.create({
            origin, 
            name: 'a', 
            stock: 1, 
        }), { by });
        const second = await products.upsert(products.create({
            origin, 
            name: 'a', 
            stock: 2, 
        }), { by });
        const [, last] = await products.upsertMany([
            products.create({
                origin, 
                name: 'a', 
                stock: 4, 
            }),
            products.create({
                name: 'a', 
                market: 'main', 
                stock: 5, 
            }),
        ], { by });

        expect(second.id).toBe(first.id);
        expect(last).toMatchObject({ id: first.id, stock: 5 });
        expect(await products.findManyBy({})).toHaveLength(1);
    });

    it('should run one statement only without an override, on postgres', async () => {
        const statements: string[] = [];
        const recorded = await createTestDataSource([ProductEntity], recordStatements(statements));

        try {
            const repository = new Repository(recorded.getRepository(ProductEntity));

            statements.length = 0;
            await repository.upsert(repository.create({ origin, name: 'a' }), { by });

            const isPlain = databaseType === 'postgres' && Repository === ItemRepository;

            expect(statements.some((statement) => statement.includes('ON CONFLICT'))).toBe(isPlain);
            expect(statements.length === 1).toBe(isPlain);
        } finally {
            await recorded.destroy();
        }
    });

    it('should keep a required column no update writes', async () => {
        const { id } = await products.upsert(products.create({ origin, name: 'a' }), { by });

        expect(await products.upsert(products.create({ name: 'a' }), { by })).toMatchObject({ id, origin });
    });

    it('should replace a column no insert writes', async () => {
        const reviews = createRepository(ReviewEntity);
        const { id } = await reviews.upsert(reviews.create({ name: 'a' }), { by: ['name'] });

        expect(await reviews.upsert(reviews.create({ name: 'a', note: 'good' }), { by: ['name'] })).toMatchObject({ id, note: 'good' });
        expect(await reviews.upsert(reviews.create({ name: 'a' }), { by: ['name'] })).toMatchObject({ id, note: null });
    });

    it('should tell keys apart by what is stored', async () => {
        const [, last] = await products.upsertMany([
            products.create({
                origin, 
                name: 'a', 
                stock: 1, 
            }),
            products.create({
                origin, 
                name: ' a ', 
                stock: 2, 
            }),
        ], { by });

        expect(await products.findManyBy({})).toEqual([last]);
        expect(last).toMatchObject({ name: 'a', stock: 2 });
    });

    it('should store an entity that carries a delete date', async () => {
        const deletedAt = new Date('2020-01-01T00:00:00.000Z');

        await products.upsert(products.create({ origin, name: 'a' }), { by });

        const replaced = await products.upsert(products.create({
            origin, 
            name: 'a', 
            deletedAt, 
        }), { by });
        const inserted = await products.upsert(products.create({
            origin, 
            name: 'b', 
            deletedAt, 
        }), { by });

        expect(replaced.deletedAt).toEqual(deletedAt);
        expect(inserted.deletedAt).toEqual(deletedAt);
        expect(await products.findManyBy({})).toEqual([]);
    });

    it('should not replace the row of another type of the table', async () => {
        const cars = createRepository(CarEntity);
        const buses = createRepository(BusEntity);
        const bus = await buses.upsert(buses.create({ name: 'a', seats: 40 }), { by: ['name'] });

        await expect(cars.upsert(cars.create({ name: 'a', doors: 4 }), { by: ['name'] })).rejects.toThrow(EntityConflictError);
        expect(await buses.findOneBy({ name: 'a' })).toEqual(bus);
    });

    it.runIf(isServer)('should store its values over the ones of a writer it waited for', async () => {
        await products.insert(products.create({
            origin,
            name: 'a', 
            code: '1', 
            stock: 0, 
        }));

        const queryRunner = dataSource.createQueryRunner();

        await queryRunner.startTransaction();
        await queryRunner.manager.update(ProductEntity, { name: 'a' }, { code: '2' });

        const upserted = products.upsert(products.create({
            origin,
            name: 'a', 
            code: '1', 
            stock: 1, 
        }), { by });

        try {
            await waitForBlockedStatement(dataSource);
            await queryRunner.commitTransaction();
        } finally {
            await queryRunner.release();
        }

        expect(await upserted).toMatchObject({ code: '1', stock: 1 });
        expect(await products.findOneBy({ name: 'a' })).toMatchObject({ code: '1', stock: 1 });
    });

    it.runIf(isServer)('should replace a row its snapshot does not hold', async () => {
        await products.transaction(async (tx) => {
            await tx.findManyBy({});
            await products.insert(products.create({
                origin, 
                name: 'a', 
                stock: 1, 
            }));

            expect(await tx.upsert(tx.create({
                origin, 
                name: 'a', 
                stock: 2, 
            }), { by })).toMatchObject({ stock: 2 });
        });
    });
});
