/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import { defineQuery, defineSchema } from '@rapiq/core';
import type { DataSource, Repository } from 'typeorm';
import {
    afterEach,
    describe,
    expect,
    it,
} from 'vitest';
import type { AttributeStore } from '../../../src';
import {
    TypeormEntityRepository,
    defineAttributeKeyResolvers,
    hydrateAttributeStore,
    saveWithAttributeStore,
} from '../../../src';
import { IncompleteAttributeEntity } from '../../data/incomplete-attribute';
import { RegionEntity } from '../../data/region';
import { RegionAttributeEntity } from '../../data/region-attribute';
import { RegionAttributeRepository } from '../../data/region-attribute-repository';
import { RegionRepository } from '../../data/region-repository';
import { createTestDataSource } from '../../data-source';

const INCOMPLETE_STORE: AttributeStore = {
    target: IncompleteAttributeEntity,
    foreignKey: 'regionCode',
    custom: true,
};

class IncompleteRegionRepository extends TypeormEntityRepository<RegionEntity> {
    constructor(repository: Repository<RegionEntity>) {
        super(repository, {
            alias: 'region',
            target: RegionEntity,
            entity: 'region',
            requiredProperties: ['code'],
            attributes: INCOMPLETE_STORE,
            query: {
                schema: defineSchema<RegionEntity>({ name: 'region' }),
                keyResolvers: defineAttributeKeyResolvers({ region: INCOMPLETE_STORE }),
            },
        });
    }
}

describe('attribute (entity of the rows)', () => {
    let dataSource: DataSource;

    afterEach(async () => {
        await dataSource.destroy();
    });

    it('should serve an entity with column names, defaults and dates of its own', async () => {
        dataSource = await createTestDataSource([RegionEntity, RegionAttributeEntity]);

        const regions = new RegionRepository(dataSource.getRepository(RegionEntity));
        const attributes = new RegionAttributeRepository(dataSource.getRepository(RegionAttributeEntity));

        await regions.insert(regions.create({
            code: 'de',
            name: 'Germany',
            tenantId: 'a',
            locale: 'de',
            attributes: { size: 3 },
        }));

        const names = dataSource.getMetadata(RegionAttributeEntity).columns.map((column) => column.databaseName);

        expect(names).toEqual(expect.arrayContaining(['attribute_name', 'attribute_kind', 'value_type', 'value_hash', 'created_at']));

        const { data } = await regions.findMany(defineQuery({
            fields: ['code', 'locale', 'attributes.size'],
            filters: { 'attributes.size': 3, locale: 'DE' },
        }));

        expect(data).toMatchObject([{
            code: 'de', 
            locale: 'de', 
            attributes: { size: 3 }, 
        }]);

        const row = await attributes.save(attributes.create({
            regionCode: 'de',
            name: 'color',
            value: 'red',
        }));

        expect(row).toMatchObject({
            kind: 'custom',
            value: 'red',
            tenantId: 'a',
            createdAt: expect.stringMatching(/^\d{4}-\d{2}-\d{2}T.+Z$/),
        });
        expect(await regions.findOneById('de')).toMatchObject({ locale: 'de', attributes: { size: 3, color: 'red' } });
    });

    it('should refuse an entity without the properties of a row, and name them', async () => {
        dataSource = await createTestDataSource([RegionEntity, IncompleteAttributeEntity]);

        const repository = dataSource.getRepository(RegionEntity);
        const region = repository.create({ code: 'de', name: 'Germany' });
        const message = 'The entity of an attribute store requires the properties of a row, IncompleteAttributeEntity lacks valueType, valueHash.';

        await expect(saveWithAttributeStore(repository, INCOMPLETE_STORE, region)).rejects.toThrow(new TypeError(message));
        expect(await repository.count()).toBe(0);

        await expect(hydrateAttributeStore(dataSource.manager, INCOMPLETE_STORE, [region], { custom: true }))
            .rejects.toThrow(message);
        await expect(new IncompleteRegionRepository(repository).findMany(defineQuery())).rejects.toThrow(message);
    });
});
