/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import { Column, Entity, PrimaryGeneratedColumn } from 'typeorm';

/** Its note is not written by an insert, so no single statement can upsert it. */
@Entity({ name: 'review' })
export class ReviewEntity {
    @PrimaryGeneratedColumn('uuid')
    id!: string;

    @Column({
        type: 'varchar',
        length: 64,
        unique: true,
    })
    name!: string;

    @Column({
        type: 'varchar',
        length: 64,
        nullable: true,
        insert: false,
    })
    note!: string | null;
}
