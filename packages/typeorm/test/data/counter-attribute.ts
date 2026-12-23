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
import { CounterEntity } from './counter';

@Entity({ name: 'counter_attribute' })
@Unique(['name', 'counterId', 'kind'])
export class CounterAttributeEntity extends AttributeEntity {
    @Column({ type: 'int' })
    counterId!: number;

    @ManyToOne(() => CounterEntity, { onDelete: 'CASCADE' })
    @JoinColumn({ name: 'counterId' })
    counter?: CounterEntity;
}
