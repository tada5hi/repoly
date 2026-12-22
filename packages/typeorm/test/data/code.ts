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
import type { ContractCodeEntity } from '../../../core/test/contract';

/** An entity of the shared contract suite whose primary column is not named `id`. */
@Entity({ name: 'code' })
@Unique(['name'])
export class CodeEntity implements ContractCodeEntity {
    @PrimaryGeneratedColumn('uuid')
    code!: string;

    @Column({ type: 'varchar', length: 128 })
    name!: string;

    @Column({
        type: 'varchar',
        length: 128,
        nullable: true,
    })
    value!: string | null;
}
