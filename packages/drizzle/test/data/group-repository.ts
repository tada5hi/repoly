/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import { eq } from 'drizzle-orm';
import type { DrizzleDatabase } from '../../src';
import { DrizzleEntityRepository } from '../../src';
import { members, records } from './schema';

export type Group = { id: string, name: string };

/** Keeps a record per removed group, and removes its members unless the group is named `kept`. */
export class GroupRepository extends DrizzleEntityRepository<Group> {
    /** An instance is built per transaction. */
    static removed: Group[] = [];

    protected override async beforeRemove(entity: Group, db: DrizzleDatabase): Promise<void> {
        GroupRepository.removed.push(entity);

        await db.insert(records).values({ name: `removed:${entity.name}` });

        if (entity.name !== 'kept') {
            await db.delete(members).where(eq(members.groupId, entity.id));
        }
    }
}
