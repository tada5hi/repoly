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

@Entity({ name: 'order_label' })
export class OrderLabelEntity {
    @PrimaryColumn({ type: 'varchar', length: 128 })
    text!: string;

    @Column({ type: 'varchar', length: 128 })
    orderNumber!: string;

    @ManyToOne('OrderEntity', 'labels', { onDelete: 'CASCADE' })
    @JoinColumn({ name: 'orderNumber' })
    order?: OrderEntity;
}
