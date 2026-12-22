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
import { AttributeEntity } from '../../src';
import { AccountEntity } from './account';

@Entity({ name: 'account_attribute' })
@Unique(['name', 'accountId', 'kind'])
export class AccountAttributeEntity extends AttributeEntity {
    @Column({ type: 'varchar' })
    accountId!: string;

    @ManyToOne(() => AccountEntity, { onDelete: 'CASCADE' })
    @JoinColumn({ name: 'accountId' })
    account?: AccountEntity;

    /** Copied from the account by the store. */
    @Column({
        type: 'varchar',
        length: 128,
        nullable: true,
    })
    tenantId!: string | null;
}
