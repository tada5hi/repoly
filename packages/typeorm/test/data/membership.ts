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
import { UserEntity } from './user';

/** A junction: it has no name. */
@Entity({ name: 'membership' })
export class MembershipEntity {
    @PrimaryGeneratedColumn('uuid')
    id!: string;

    @Column({ type: 'varchar' })
    userId!: string;

    @ManyToOne(() => UserEntity, { onDelete: 'CASCADE' })
    @JoinColumn({ name: 'userId' })
    user?: UserEntity;

    @Column({ type: 'varchar' })
    groupId!: string;

    @ManyToOne(() => GroupEntity, { onDelete: 'CASCADE' })
    @JoinColumn({ name: 'groupId' })
    group?: GroupEntity;
}
