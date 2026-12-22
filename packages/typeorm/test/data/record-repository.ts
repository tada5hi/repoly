/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import type { EntityManager, Repository } from 'typeorm';
import { TypeormEntityRepository } from '../../src';
import { RecordEntity } from './record';

export class RecordRepository extends TypeormEntityRepository<RecordEntity> {
    constructor(repository: Repository<RecordEntity>) {
        super(repository, {
            alias: 'record',
            target: RecordEntity,
            entity: 'record',
            scopeColumns: ['scopeId'],
        });
    }

    get manager(): EntityManager {
        return this.repository.manager;
    }

    async write<O>(fn: () => Promise<O>): Promise<O> {
        return this.persist(fn);
    }
}
