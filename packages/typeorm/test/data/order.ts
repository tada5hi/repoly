/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import { 
    Column, 
    Entity, 
    OneToMany, 
    PrimaryColumn, 
} from 'typeorm';
import { OrderLabelEntity } from './order-label';
import { OrderLineEntity } from './order-line';

/** Its to-many relations reach a composite key and one that is not named `id`. */
@Entity({ name: 'order' })
export class OrderEntity {
    @PrimaryColumn({ type: 'varchar', length: 128 })
    number!: string;

    @Column({ type: 'varchar', length: 128 })
    name!: string;

    @OneToMany(() => OrderLineEntity, (line) => line.order)
    lines?: OrderLineEntity[];

    @OneToMany(() => OrderLabelEntity, (label) => label.order)
    labels?: OrderLabelEntity[];
}
