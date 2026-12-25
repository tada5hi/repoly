/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import type { Repository } from 'typeorm';
import { TypeormEntityRepository } from '../../src';
import { DraftEntity } from './draft';

export class DraftRepository extends TypeormEntityRepository<DraftEntity> {
    constructor(repository: Repository<DraftEntity>) {
        super(repository, {
            alias: 'draft',
            target: DraftEntity,
            entity: 'draft',
        });
    }
}
