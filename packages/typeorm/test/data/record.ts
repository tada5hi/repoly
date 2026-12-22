/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import {
    Column,
    Entity,
    PrimaryGeneratedColumn,
    Unique,
} from 'typeorm';
import type { ContractEntity } from '../../../core/test/contract';

/** The entity of the shared contract suite. */
@Entity({ name: 'record' })
@Unique(['name', 'scopeId'])
export class RecordEntity implements ContractEntity {
    @PrimaryGeneratedColumn('uuid')
    id!: string;

    @Column({ type: 'varchar', length: 128 })
    name!: string;

    @Column({
        type: 'varchar',
        length: 128,
        nullable: true,
    })
    scopeId!: string | null;

    @Column({
        type: 'varchar',
        length: 128,
        nullable: true,
    })
    value!: string | null;
}
