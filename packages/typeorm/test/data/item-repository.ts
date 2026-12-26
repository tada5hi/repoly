/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import type { ObjectLiteral, Repository } from 'typeorm';
import { TypeormEntityRepository } from '../../src';

/** A repository of any entity, without an override. */
export class ItemRepository<T extends ObjectLiteral> extends TypeormEntityRepository<T> {
    constructor(repository: Repository<T>) {
        super(repository, {
            alias: 'item',
            target: repository.target,
            entity: 'item',
        });
    }
}
