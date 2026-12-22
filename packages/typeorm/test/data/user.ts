/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import {
    Column,
    CreateDateColumn,
    Entity,
    JoinColumn,
    ManyToOne,
    OneToMany,
    PrimaryGeneratedColumn,
    Unique,
} from 'typeorm';
import { GroupEntity } from './group';
import { TokenEntity } from './token';

@Entity({ name: 'user' })
@Unique(['name', 'tenantId'])
export class UserEntity {
    @PrimaryGeneratedColumn('uuid')
    id!: string;

    @Column({ type: 'varchar', length: 128 })
    name!: string;

    @Column({
        type: 'varchar',
        length: 128,
        nullable: true,
    })
    tenantId!: string | null;

    @Column({
        type: 'varchar',
        length: 128,
        default: 'active',
    })
    status!: string;

    @Column({
        type: 'varchar',
        length: 128,
        nullable: true,
        select: false,
    })
    secret?: string | null;

    @CreateDateColumn()
    createdAt!: Date;

    @Column({
        type: 'varchar',
        length: 36,
        nullable: true,
    })
    groupId!: string | null;

    @ManyToOne(() => GroupEntity, { nullable: true, onDelete: 'CASCADE' })
    @JoinColumn({ name: 'groupId' })
    group?: GroupEntity | null;

    @OneToMany(() => TokenEntity, (token) => token.user)
    tokens?: TokenEntity[];

    /** Set by the extension of a read, no column. */
    extended?: 'one' | 'many';
}
