/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import type { Repository } from 'typeorm';
import { TypeormAttributeRepository } from '../../src';
import { RegionAttributeEntity } from './region-attribute';
import { REGION_ATTRIBUTE_STORE } from './region-repository';

export class RegionAttributeRepository extends TypeormAttributeRepository<RegionAttributeEntity> {
    constructor(repository: Repository<RegionAttributeEntity>) {
        super(repository, {
            alias: 'regionAttribute',
            target: RegionAttributeEntity,
            entity: 'region attribute',
            store: REGION_ATTRIBUTE_STORE,
        });
    }
}
