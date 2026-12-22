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
import { GroupEntity } from './group';

/** Loads its group with every read. */
@Entity({ name: 'member' })
export class MemberEntity {
    @PrimaryGeneratedColumn('uuid')
    id!: string;

    @Column({ type: 'varchar', length: 128 })
    name!: string;

    @ManyToOne(() => GroupEntity, { nullable: true, eager: true })
    @JoinColumn({ name: 'groupId' })
    group?: GroupEntity | null;
}
