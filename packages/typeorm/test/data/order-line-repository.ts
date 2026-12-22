/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import type { IQuery } from '@rapiq/core';
import type { Repository } from 'typeorm';
import { TypeormEntityRepository } from '../../src';
import { OrderLineEntity } from './order-line';

export class OrderLineRepository extends TypeormEntityRepository<OrderLineEntity> {
    constructor(repository: Repository<OrderLineEntity>) {
        super(repository, {
            alias: 'line',
            target: OrderLineEntity,
            entity: 'order line',
        });
    }

    get keyProperties(): readonly string[] {
        return this.primaryProperties;
    }

    async findOneByQuery(idOrName: string, query?: IQuery): Promise<OrderLineEntity | null> {
        return this.findOneWithQuery(idOrName, query);
    }
}
