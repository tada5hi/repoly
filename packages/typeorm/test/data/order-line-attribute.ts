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
} from 'typeorm';
import { AttributeEntity } from './attribute';
import { OrderLineEntity } from './order-line';

/** The rows of a parent an attribute store can not serve: its key is composite. */
@Entity({ name: 'order_line_attribute' })
export class OrderLineAttributeEntity extends AttributeEntity {
    @Column({ type: 'varchar', length: 128 })
    orderNumber!: string;

    @Column({ type: 'int' })
    position!: number;

    @ManyToOne(() => OrderLineEntity, { onDelete: 'CASCADE' })
    @JoinColumn([
        { name: 'orderNumber', referencedColumnName: 'orderNumber' },
        { name: 'position', referencedColumnName: 'position' },
    ])
    line?: OrderLineEntity;
}
