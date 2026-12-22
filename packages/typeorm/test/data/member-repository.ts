/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import type { Repository } from 'typeorm';
import { TypeormEntityRepository } from '../../src';
import { MemberEntity } from './member';

export class MemberRepository extends TypeormEntityRepository<MemberEntity> {
    constructor(repository: Repository<MemberEntity>) {
        super(repository, {
            alias: 'member',
            target: MemberEntity,
            entity: 'member',
        });
    }
}
