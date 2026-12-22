/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import type { IQuery } from '@rapiq/core';
import type { Repository } from 'typeorm';
import { TypeormEntityRepository } from '../../src';
import { OrderEntity } from './order';

export class OrderRepository extends TypeormEntityRepository<OrderEntity> {
    constructor(repository: Repository<OrderEntity>) {
        super(repository, {
            alias: 'order',
            target: OrderEntity,
            entity: 'order',
            requiredProperties: ['number'],
            isId: (value) => /^\d+$/.test(value),
        });
    }

    async findOneByQuery(idOrName: string, query?: IQuery): Promise<OrderEntity | null> {
        return this.findOneWithQuery(idOrName, query);
    }
}
