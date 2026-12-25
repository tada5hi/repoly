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
    Unique,
    UpdateDateColumn,
} from 'typeorm';
import { FolderEntity } from './folder';

/** Its foreign key does not cascade: a folder with a document can not be removed. */
@Entity({ name: 'document' })
@Unique(['name'])
export class DocumentEntity {
    @PrimaryGeneratedColumn('uuid')
    id!: string;

    @Column({ type: 'varchar', length: 128 })
    name!: string;

    @Column({ type: 'int', default: 0 })
    position!: number;

    @Column({
        type: 'varchar',
        length: 128,
        nullable: true,
    })
    note!: string | null;

    @Column({
        type: 'varchar',
        length: 128,
        update: false,
        default: 'draft',
    })
    origin!: string;

    @UpdateDateColumn()
    updatedAt!: Date;

    @Column({ type: 'varchar', nullable: true })
    folderId!: string | null;

    @ManyToOne(() => FolderEntity, { nullable: true })
    @JoinColumn({ name: 'folderId' })
    folder?: FolderEntity | null;

    /** A relation without a property for its reference value. */
    @ManyToOne(() => FolderEntity, { nullable: true })
    archive?: FolderEntity | null;
}
