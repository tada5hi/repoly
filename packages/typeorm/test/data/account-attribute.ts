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
import { AccountEntity } from './account';
import { AccountContact } from './account-contact';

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

    /** A column of the consumer the store knows nothing of. */
    @Column({
        type: 'varchar',
        length: 128,
        nullable: true,
    })
    note!: string | null;

    /** Not selected by a read. */
    @Column({
        type: 'varchar',
        length: 128,
        nullable: true,
        select: false,
    })
    origin?: string | null;

    @Column(() => AccountContact)
    contact!: AccountContact;
}
