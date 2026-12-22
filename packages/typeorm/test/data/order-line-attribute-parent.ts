/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import { defineSchema } from '@rapiq/core';
import type { Repository } from 'typeorm';
import type { AttributeStore } from '../../src';
import { TypeormEntityRepository, defineAttributeKeyResolvers } from '../../src';
import { OrderLineEntity } from './order-line';
import { OrderLineAttributeEntity } from './order-line-attribute';

export const ORDER_LINE_ATTRIBUTE_STORE: AttributeStore = {
    target: OrderLineAttributeEntity,
    foreignKey: 'orderNumber',
    attributes: true,
};

/** Misconfigured: its key is composite, which an attribute store can not serve. */
export class OrderLineAttributeParentRepository extends TypeormEntityRepository<OrderLineEntity> {
    constructor(repository: Repository<OrderLineEntity>) {
        super(repository, {
            alias: 'line',
            target: OrderLineEntity,
            entity: 'order line',
            attributes: ORDER_LINE_ATTRIBUTE_STORE,
            query: {
                schema: defineSchema<OrderLineEntity>({ name: 'orderLine' }),
                keyResolvers: defineAttributeKeyResolvers({ orderLine: ORDER_LINE_ATTRIBUTE_STORE }),
            },
        });
    }
}
