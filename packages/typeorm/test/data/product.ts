/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import {
    Column,
    DeleteDateColumn,
    Entity,
    PrimaryGeneratedColumn,
    Unique,
} from 'typeorm';

/** Columns whose stored form differs from the one of the entity, with defaults, one of them in a unique key. */
@Entity({ name: 'product' })
@Unique(['name', 'market'])
export class ProductEntity {
    @PrimaryGeneratedColumn('uuid')
    id!: string;

    @Column({
        type: 'varchar',
        length: 64,
        transformer: {
            to: (value: unknown) => (typeof value === 'string' ? value.trim() : value),
            from: (value: unknown) => value,
        },
    })
    name!: string;

    @Column({
        type: 'varchar',
        length: 64,
        default: 'main',
    })
    market!: string;

    @Column({
        type: 'varchar',
        length: 64,
        default: 'enc:none',
        transformer: {
            to: (value: unknown) => (typeof value === 'string' ? `enc:${value}` : value),
            from: (value: unknown) => (typeof value === 'string' ? value.replace(/^enc:/, '') : value),
        },
    })
    code!: string;

    @Column({ type: 'simple-json', nullable: true })
    details!: Record<string, unknown> | null;

    @Column({ type: 'simple-array', nullable: true })
    tags!: string[] | null;

    @Column({ type: 'date', nullable: true })
    releasedOn!: string | null;

    @Column({ type: 'boolean', default: true })
    isActive!: boolean;

    @Column({ type: 'int', default: 3 })
    stock!: number;

    /** Set once, and required without a default. */
    @Column({
        type: 'varchar', 
        length: 64, 
        update: false, 
    })
    origin!: string;

    /** Not written by an insert. */
    @Column({
        type: 'varchar',
        length: 64,
        nullable: true,
        insert: false,
    })
    review!: string | null;

    @DeleteDateColumn()
    deletedAt!: Date | null;
}
