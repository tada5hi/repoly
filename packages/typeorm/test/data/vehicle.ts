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
    TableInheritance,
} from 'typeorm';

/** Two entities in one table, with a unique key across both. */
@Entity({ name: 'vehicle' })
@TableInheritance({
    column: {
        type: 'varchar',
        length: 16,
        name: 'type',
    },
})
export class VehicleEntity {
    @PrimaryGeneratedColumn('uuid')
    id!: string;

    @Column({
        type: 'varchar',
        length: 64,
        unique: true,
    })
    name!: string;
}
