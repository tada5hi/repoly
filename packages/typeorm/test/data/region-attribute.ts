/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import type { AttributeKind, AttributeValue, AttributeValueType } from 'repoly';
import type { ValueTransformer } from 'typeorm';
import {
    Column,
    CreateDateColumn,
    Entity,
    Index,
    JoinColumn,
    ManyToOne,
    PrimaryGeneratedColumn,
    Unique,
    UpdateDateColumn,
} from 'typeorm';
import type { AttributeRow } from '../../src';
import { RegionEntity } from './region';

const dateToISOString: ValueTransformer = {
    to: (value: unknown) => value,
    from: (value: unknown) => (value instanceof Date ? value.toISOString() : value),
};

/** Rows under database names, defaults and date types of their own. */
@Entity({ name: 'region_attribute' })
@Unique(['name', 'regionCode', 'kind'])
@Index(['kind', 'name', 'valueHash'])
export class RegionAttributeEntity implements AttributeRow {
    @PrimaryGeneratedColumn('uuid')
    id!: string;

    @Column({
        name: 'attribute_name', 
        type: 'varchar', 
        length: 255, 
    })
    name!: string;

    @Column({
        name: 'attribute_kind',
        type: 'varchar',
        length: 16,
        default: 'internal',
    })
    kind!: `${AttributeKind}`;

    @Column({
        name: 'value_type',
        type: 'varchar',
        length: 16,
        default: 'string',
    })
    valueType!: `${AttributeValueType}`;

    @Column({
        name: 'attribute_value', 
        type: 'text', 
        nullable: true, 
    })
    value!: AttributeValue;

    @Column({
        name: 'value_hash',
        type: 'varchar',
        length: 64,
        nullable: true,
        select: false,
    })
    valueHash?: string | null;

    @CreateDateColumn({ name: 'created_at', transformer: dateToISOString })
    createdAt!: string;

    @UpdateDateColumn({ name: 'updated_at', transformer: dateToISOString })
    updatedAt!: string;

    @Column({
        name: 'region_code', 
        type: 'varchar', 
        length: 128, 
    })
    regionCode!: string;

    @ManyToOne(() => RegionEntity, { onDelete: 'CASCADE' })
    @JoinColumn({ name: 'region_code' })
    region?: RegionEntity;

    @Column({
        name: 'tenant_id',
        type: 'varchar',
        length: 128,
        nullable: true,
    })
    tenantId!: string | null;
}
