/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import {
    Column,
    Entity,
    JoinColumn,
    ManyToOne,
    PrimaryGeneratedColumn,
} from 'typeorm';
import { AccountEntity } from './account';

/** Reaches an entity with an attribute store through a relation. */
@Entity({ name: 'note' })
export class NoteEntity {
    @PrimaryGeneratedColumn('uuid')
    id!: string;

    @Column({ type: 'varchar', length: 128 })
    text!: string;

    @Column({ type: 'varchar' })
    accountId!: string;

    @ManyToOne(() => AccountEntity, { onDelete: 'CASCADE' })
    @JoinColumn({ name: 'accountId' })
    account?: AccountEntity;
}
