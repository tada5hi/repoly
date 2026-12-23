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
    Unique,
} from 'typeorm';
import { AttributeEntity } from './attribute';
import { GroupEntity } from './group';

/** The rows of a parent without an update date and without a scope. */
@Entity({ name: 'group_attribute' })
@Unique(['name', 'groupId', 'kind'])
export class GroupAttributeEntity extends AttributeEntity {
    @Column({ type: 'varchar' })
    groupId!: string;

    @ManyToOne(() => GroupEntity, { onDelete: 'CASCADE' })
    @JoinColumn({ name: 'groupId' })
    group?: GroupEntity;
}
