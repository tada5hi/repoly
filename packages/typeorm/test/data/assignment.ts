/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import {
    Column,
    Entity,
    PrimaryColumn,
    Unique,
} from 'typeorm';
import type { ContractAssignmentEntity } from '../../../core/test/contract';

/** An entity of the shared contract suite with a composite primary key. */
@Entity({ name: 'assignment' })
@Unique(['value'])
export class AssignmentEntity implements ContractAssignmentEntity {
    @PrimaryColumn({ type: 'varchar', length: 128 })
    accountId!: string;

    @PrimaryColumn({ type: 'varchar', length: 128 })
    roleId!: string;

    @Column({
        type: 'varchar',
        length: 128,
        nullable: true,
    })
    value!: string | null;
}
