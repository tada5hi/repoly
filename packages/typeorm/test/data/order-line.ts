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
    PrimaryColumn,
} from 'typeorm';
import type { OrderEntity } from './order';

/** A part of its composite key is the relation to the order. */
@Entity({ name: 'order_line' })
export class OrderLineEntity {
    @PrimaryColumn({ type: 'varchar', length: 128 })
    orderNumber!: string;

    @PrimaryColumn({ type: 'int' })
    position!: number;

    @Column({ type: 'varchar', length: 128 })
    name!: string;

    @ManyToOne('OrderEntity', 'lines', { onDelete: 'CASCADE' })
    @JoinColumn({ name: 'orderNumber' })
    order?: OrderEntity;
}
