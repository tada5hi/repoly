/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import { Column, Entity, PrimaryGeneratedColumn } from 'typeorm';

/** The parent of an attribute store with a numeric key. */
@Entity({ name: 'counter' })
export class CounterEntity {
    @PrimaryGeneratedColumn()
    no!: number;

    @Column({ type: 'varchar', length: 128 })
    name!: string;
}
