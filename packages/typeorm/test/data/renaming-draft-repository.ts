/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import type { DraftEntity } from './draft';
import { DraftRepository } from './draft-repository';

/** Changes the key of what it is handed. */
export class RenamingDraftRepository extends DraftRepository {
    static id: string;

    protected override async beforeRemove(entity: DraftEntity): Promise<void> {
        entity.id = RenamingDraftRepository.id;
    }
}
