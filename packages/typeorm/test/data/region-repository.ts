/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import type { Repository } from 'typeorm';
import type { AttributeStore } from '../../src';
import { TypeormEntityRepository, defineAttributeKeyResolvers } from '../../src';
import { RegionEntity } from './region';
import { RegionAttributeEntity } from './region-attribute';
import { defineSchema } from '@rapiq/core';

export const REGION_ATTRIBUTE_STORE: AttributeStore = {
    target: RegionAttributeEntity,
    foreignKey: 'regionCode',
    properties: ['locale'],
    attributes: true,
    scopeProperties: ['tenantId'],
    customKeysMax: 2,
};

export class RegionRepository extends TypeormEntityRepository<RegionEntity> {
    constructor(repository: Repository<RegionEntity>) {
        super(repository, {
            alias: 'region',
            target: RegionEntity,
            entity: 'region',
            requiredProperties: ['code'],
            isId: (value) => /^[a-z]{2}$/.test(value),
            attributes: REGION_ATTRIBUTE_STORE,
            query: {
                schema: defineSchema<RegionEntity>({ name: 'region' }),
                keyResolvers: defineAttributeKeyResolvers({ region: REGION_ATTRIBUTE_STORE }),
            },
        });
    }
}
