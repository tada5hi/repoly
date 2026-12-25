/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import { MemoryEntityRepository } from '../../src';

export type TrackedEntity = {
    id: string,
    name: string,
    scopeId?: string | null,
};

/** Keeps a row per removed one, and refuses the removal of a row named `locked`. */
export class TrackedRepository extends MemoryEntityRepository<TrackedEntity> {
    readonly removed: TrackedEntity[] = [];

    protected override async beforeRemove(entity: TrackedEntity): Promise<void> {
        // a hook that waits lets another caller in
        await new Promise((resolve) => {
            setTimeout(resolve, 1);
        });

        this.removed.push(entity);
        await this.save(this.create({ name: `removed:${entity.name}` }));

        if (entity.name === 'locked') {
            throw new Error('locked');
        }
    }
}
