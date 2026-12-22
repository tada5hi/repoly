/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import type { Repository } from 'typeorm';
import { TypeormEntityRepository } from '../../src';
import { AssignmentEntity } from './assignment';

export class AssignmentRepository extends TypeormEntityRepository<AssignmentEntity> {
    constructor(repository: Repository<AssignmentEntity>) {
        super(repository, {
            alias: 'assignment',
            target: AssignmentEntity,
            entity: 'assignment',
        });
    }
}
