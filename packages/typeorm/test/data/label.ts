/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import { Column, Entity, PrimaryGeneratedColumn } from 'typeorm';

/** A column whose stored form is not the value of the entity. */
@Entity({ name: 'label' })
export class LabelEntity {
    @PrimaryGeneratedColumn('uuid')
    id!: string;

    @Column({
        type: 'varchar',
        length: 128,
        nullable: true,
        transformer: {
            to: (value: string | null) => (value ? `stored:${value}` : value),
            from: (value: string | null) => (value ? value.replace('stored:', '') : value),
        },
    })
    text!: string | null;
}
