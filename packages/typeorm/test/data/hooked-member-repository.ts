/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import type { EntityManager, Repository } from 'typeorm';
import { MemberEntity } from './member';
import { MemberRepository } from './member-repository';

/** Remembers what the hook got. */
export class HookedMemberRepository extends MemberRepository {
    readonly removed: MemberEntity[] = [];

    constructor(repository: Repository<MemberEntity>, removed: MemberEntity[] = []) {
        super(repository);

        this.removed = removed;
    }

    override withManager(manager: EntityManager): this {
        return new HookedMemberRepository(manager.getRepository(MemberEntity), this.removed) as this;
    }

    protected override async beforeRemove(entity: MemberEntity): Promise<void> {
        this.removed.push({ ...entity });
    }
}
