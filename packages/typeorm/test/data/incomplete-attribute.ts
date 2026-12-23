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
    PrimaryGeneratedColumn,
} from 'typeorm';
import { RegionEntity } from './region';

/** Rows an attribute store can not serve: `valueType` and `valueHash` are missing. */
@Entity({ name: 'incomplete_attribute' })
export class IncompleteAttributeEntity {
    @PrimaryGeneratedColumn('uuid')
    id!: string;

    @Column({ type: 'varchar', length: 255 })
    name!: string;

    @Column({ type: 'varchar', length: 16 })
    kind!: string;

    @Column({ type: 'text', nullable: true })
    value!: string | null;

    @Column({ type: 'varchar', length: 128 })
    regionCode!: string;

    @ManyToOne(() => RegionEntity, { onDelete: 'CASCADE' })
    @JoinColumn({ name: 'regionCode' })
    region?: RegionEntity;
}
