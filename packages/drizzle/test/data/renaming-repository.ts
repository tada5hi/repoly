/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import { DrizzleEntityRepository } from '../../src';

/** Changes the key of what it is handed. */
export class RenamingRepository<T extends { id: string }> extends DrizzleEntityRepository<T> {
    static id: string;

    protected override async beforeRemove(entity: T): Promise<void> {
        entity.id = RenamingRepository.id;
    }
}
