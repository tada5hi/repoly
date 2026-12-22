/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import type { Repository } from 'typeorm';
import { TypeormEntityRepository } from '../../src';
import { MembershipEntity } from './membership';

export class MembershipRepository extends TypeormEntityRepository<MembershipEntity> {
    constructor(repository: Repository<MembershipEntity>) {
        super(repository, {
            alias: 'membership',
            target: MembershipEntity,
            entity: 'membership',
        });
    }
}
