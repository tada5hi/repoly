/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import type { AttributeValue } from '@repoly/core';
import {
    Column,
    Entity,
    PrimaryColumn,
    UpdateDateColumn,
} from 'typeorm';

/** The parent of an attribute store whose primary column is not named `id`. */
@Entity({ name: 'region' })
export class RegionEntity {
    @PrimaryColumn({ type: 'varchar', length: 128 })
    code!: string;

    @Column({ type: 'varchar', length: 128 })
    name!: string;

    @Column({
        type: 'varchar',
        length: 128,
        nullable: true,
    })
    tenantId!: string | null;

    @UpdateDateColumn()
    updatedAt!: Date;

    /** A property of the attribute store, no column. */
    declare locale?: string | null;

    /** The custom attributes of the store, no column. */
    declare attributes?: Record<string, AttributeValue | undefined>;
}
