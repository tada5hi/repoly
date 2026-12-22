/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import {
    Column,
    Entity,
    JoinColumn,
    ManyToOne,
    Unique,
} from 'typeorm';
import { AttributeEntity } from '../../src';
import { RegionEntity } from './region';

@Entity({ name: 'region_attribute' })
@Unique(['name', 'regionCode', 'kind'])
export class RegionAttributeEntity extends AttributeEntity {
    @Column({ type: 'varchar', length: 128 })
    regionCode!: string;

    @ManyToOne(() => RegionEntity, { onDelete: 'CASCADE' })
    @JoinColumn({ name: 'regionCode' })
    region?: RegionEntity;

    @Column({
        type: 'varchar',
        length: 128,
        nullable: true,
    })
    tenantId!: string | null;
}
