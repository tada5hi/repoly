/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import {
    Entity,
    JoinColumn,
    ManyToOne,
    PrimaryColumn,
} from 'typeorm';
import { OrderEntity } from './order';

/** A key column shares its property with the relation to the order. */
@Entity({ name: 'order_note' })
export class OrderNoteEntity {
    @PrimaryColumn({ type: 'varchar', length: 128 })
    kind!: string;

    @PrimaryColumn({ type: 'varchar', length: 128 })
    @ManyToOne(() => OrderEntity, { onDelete: 'CASCADE' })
    @JoinColumn({ name: 'order' })
    order!: OrderEntity;
}
