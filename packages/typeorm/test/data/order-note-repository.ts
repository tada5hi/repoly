/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import type { Repository } from 'typeorm';
import { TypeormEntityRepository } from '../../src';
import { OrderNoteEntity } from './order-note';

export class OrderNoteRepository extends TypeormEntityRepository<OrderNoteEntity> {
    constructor(repository: Repository<OrderNoteEntity>) {
        super(repository, {
            alias: 'note',
            target: OrderNoteEntity,
            entity: 'order note',
        });
    }
}
