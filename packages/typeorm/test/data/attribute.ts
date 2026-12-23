/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import type { AttributeValue } from 'repoly';
import { ATTRIBUTE_NAME_LENGTH_MAX, AttributeKind, AttributeValueType } from 'repoly';
import {
    Column,
    CreateDateColumn,
    Index,
    PrimaryGeneratedColumn,
    UpdateDateColumn,
} from 'typeorm';
import type { AttributeRow } from '../../src';

/** The columns the attribute entities of the specs share. repoly ships no such class: a consumer declares its own. */
@Index(['kind', 'name', 'valueHash'])
export abstract class AttributeEntity implements AttributeRow {
    @PrimaryGeneratedColumn('uuid')
    id!: string;

    @Column({ type: 'varchar', length: ATTRIBUTE_NAME_LENGTH_MAX })
    name!: string;

    @Column({
        type: 'varchar',
        length: 16,
        default: AttributeKind.CUSTOM,
    })
    kind!: `${AttributeKind}`;

    /** A row stored without it is read as untyped. */
    @Column({
        type: 'varchar',
        length: 16,
        default: AttributeValueType.LEGACY,
    })
    valueType!: `${AttributeValueType}`;

    /**
     * Stored as the canonical text of `valueType`. Nothing converts it
     * implicitly: the attribute store and the attribute repository encode on
     * a write and decode on a read, a plain typeorm read answers the text.
     */
    @Column({ type: 'text', nullable: true })
    value!: AttributeValue;

    /**
     * SHA-256 of the lowercased text of `value`, computed in node
     * (`hashAttributeValue`): what a filter compares, as `value` has no
     * length an index could hold. Null for a row no filter reads (a secret).
     */
    @Column({
        type: 'varchar',
        length: 64,
        nullable: true,
        select: false,
    })
    valueHash?: string | null;

    @CreateDateColumn()
    createdAt!: Date;

    @UpdateDateColumn()
    updatedAt!: Date;
}
