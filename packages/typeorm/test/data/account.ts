/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import type { AttributeValue } from '@repoly/core';
import {
    Column,
    CreateDateColumn,
    Entity,
    PrimaryGeneratedColumn,
    Unique,
    UpdateDateColumn,
} from 'typeorm';
import { AccountContact } from './account-contact';

/** The parent of an attribute store. */
@Entity({ name: 'account' })
@Unique(['name'])
export class AccountEntity {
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

    @Column(() => AccountContact)
    contact!: AccountContact;

    @CreateDateColumn()
    createdAt!: Date;

    @UpdateDateColumn()
    updatedAt!: Date;

    /**
     * Properties of the attribute store, no columns. Declared only: a class
     * field would be an own key of every instance.
     */
    declare locale?: string | null;

    declare theme?: AttributeValue;

    declare secret?: string | null;

    /** The custom attributes of the store, no column. */
    declare attributes?: Record<string, AttributeValue | undefined>;
}
