/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import { Column, Entity, PrimaryGeneratedColumn } from 'typeorm';

/** Referred to by documents, whose foreign key does not cascade. */
@Entity({ name: 'folder' })
export class FolderEntity {
    @PrimaryGeneratedColumn('uuid')
    id!: string;

    @Column({ type: 'varchar', length: 128 })
    name!: string;
}
