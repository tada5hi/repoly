/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import { defineQuery } from '@rapiq/core';
import { EntityValidationError } from '@repoly/core';
import type { DataSource } from 'typeorm';
import {
    afterEach,
    beforeEach,
    describe,
    expect,
    it,
} from 'vitest';
import { hydrateAttributeStore, saveWithAttributeStore, writeAttributeStore } from '../../../src';
import { CounterEntity } from '../../data/counter';
import { CounterAttributeEntity } from '../../data/counter-attribute';
import { OrderEntity } from '../../data/order';
import { OrderLabelEntity } from '../../data/order-label';
import { OrderLineEntity } from '../../data/order-line';
import { OrderLineAttributeEntity } from '../../data/order-line-attribute';
import { ORDER_LINE_ATTRIBUTE_STORE, OrderLineAttributeParentRepository } from '../../data/order-line-attribute-parent';
import { RegionEntity } from '../../data/region';
import { RegionAttributeEntity } from '../../data/region-attribute';
import { RegionAttributeRepository } from '../../data/region-attribute-repository';
import { REGION_ATTRIBUTE_STORE, RegionRepository } from '../../data/region-repository';
import { createTestDataSource } from '../../data-source';

describe('attribute (primary key of the parent)', () => {
    let dataSource: DataSource;

    afterEach(async () => {
        await dataSource.destroy();
    });

    describe('single column of another name', () => {
        let regions: RegionRepository;
        let attributes: RegionAttributeRepository;

        const rows = async () => (await dataSource.getRepository(RegionAttributeEntity).find({ order: { name: 'ASC', regionCode: 'ASC' } }))
            .map((row) => [row.regionCode, row.name, row.value, row.tenantId]);

        beforeEach(async () => {
            dataSource = await createTestDataSource([RegionEntity, RegionAttributeEntity]);
            regions = new RegionRepository(dataSource.getRepository(RegionEntity));
            attributes = new RegionAttributeRepository(dataSource.getRepository(RegionAttributeEntity));

            await regions.insert(regions.create({
                code: 'fr',
                name: 'France',
                tenantId: 'b',
                locale: 'fr',
            }));
            await regions.insert(regions.create({
                code: 'de',
                name: 'Germany',
                tenantId: 'a',
                locale: 'de',
                attributes: { size: 3 },
            }));
        });

        it('should store the rows under the key of the parent and load them', async () => {
            expect(await rows()).toEqual([
                ['de', 'locale', 'de', 'a'],
                ['fr', 'locale', 'fr', 'b'],
                ['de', 'size', '3', 'a'],
            ]);

            for (const region of [await regions.findOneById('de'), await regions.findOneByIdOrName('Germany')]) {
                expect(region).toMatchObject({
                    code: 'de', 
                    locale: 'de', 
                    attributes: { size: 3 }, 
                });
            }
        });

        it('should update the rows, scope new ones by the stored parent and set the update date', async () => {
            const before = await regions.findOneBy({ code: 'de' });

            await regions.save(regions.create({
                code: 'de', 
                locale: null, 
                attributes: { color: 'red' }, 
            }));

            const after = await regions.findOneById('de');

            expect(after).toMatchObject({ name: 'Germany', attributes: { size: 3, color: 'red' } });
            expect(after).not.toHaveProperty('locale');
            expect(after!.updatedAt.getTime()).toBeGreaterThan(before!.updatedAt.getTime());
            expect(await rows()).toContainEqual(['de', 'color', 'red', 'a']);
        });

        it('should bound the custom attributes of a stored parent', async () => {
            await expect(regions.save(regions.create({ code: 'de', attributes: { a: 1, b: 2 } })))
                .rejects.toBeInstanceOf(EntityValidationError);
        });

        it('should serve the keys of a query', async () => {
            const { data, meta } = await regions.findMany(defineQuery({
                fields: ['name', 'locale', 'attributes.size'],
                filters: { 'attributes.size': 3 },
            }));

            expect(meta.total).toBe(1);
            expect(data).toMatchObject([{
                code: 'de', 
                locale: 'de', 
                attributes: { size: 3 }, 
            }]);
        });

        it('should write a row of the attribute repository with the scope of the parent', async () => {
            const row = await attributes.save(attributes.create({
                regionCode: 'fr', 
                name: 'size', 
                value: 5, 
            }));

            expect(row).toMatchObject({
                regionCode: 'fr', 
                tenantId: 'b', 
                value: 5, 
            });
            await expect(attributes.save(attributes.create({
                regionCode: 'xx', 
                name: 'size', 
                value: 5, 
            })))
                .rejects.toBeInstanceOf(EntityValidationError);
        });

        it('should refuse a write whose parent carries no key', async () => {
            const write = writeAttributeStore(
                dataSource.manager,
                REGION_ATTRIBUTE_STORE,
                { id: 'de' },
                { locale: 'en' },
                { replace: true },
            );

            await expect(write).rejects.toThrow(TypeError);
            expect(await rows()).toHaveLength(3);
        });
    });

    it('should serve a parent whose key is a number the database assigns', async () => {
        dataSource = await createTestDataSource([CounterEntity, CounterAttributeEntity]);

        const store = {
            target: CounterAttributeEntity, 
            foreignKey: 'counterId', 
            attributes: true, 
        };
        const repository = dataSource.getRepository<CounterEntity>(CounterEntity);
        const counter = await saveWithAttributeStore(
            repository,
            store,
            Object.assign(repository.create({ name: 'a' }), { attributes: { size: 1 } }),
        );

        expect(counter.no).toEqual(expect.any(Number));

        await saveWithAttributeStore(
            repository,
            store,
            Object.assign(repository.create({ no: counter.no, name: 'b' }), { attributes: { color: 'red' } }),
        );

        const stored = await repository.findOneByOrFail({ no: counter.no });

        await hydrateAttributeStore(dataSource.manager, store, [stored], { attributes: true });

        expect(stored).toMatchObject({ name: 'b', attributes: { size: 1, color: 'red' } });
    });

    it('should refuse a parent with a composite key', async () => {
        dataSource = await createTestDataSource([
            OrderEntity,
            OrderLabelEntity,
            OrderLineEntity,
            OrderLineAttributeEntity,
        ]);

        const store = ORDER_LINE_ATTRIBUTE_STORE;
        const repository = dataSource.getRepository(OrderLineEntity);
        const line = repository.create({
            orderNumber: '1', 
            position: 1, 
            name: 'line', 
        });
        const message = 'The parent of an attribute store requires a single primary column, OrderLineEntity has 2.';

        await expect(saveWithAttributeStore(repository, store, line)).rejects.toThrow(message);
        await expect(hydrateAttributeStore(dataSource.manager, store, [line], { attributes: true }))
            .rejects.toThrow(message);

        const lines = new OrderLineAttributeParentRepository(repository);

        for (const query of [
            defineQuery(),
            defineQuery({ fields: ['name', 'attributes.size'] }),
            defineQuery({ filters: { 'attributes.size': 3 } }),
        ]) {
            await expect(lines.findMany(query)).rejects.toThrow(TypeError);
            await expect(lines.findMany(query)).rejects.toThrow(message);
        }
    });
});
