/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import type { Repository } from 'typeorm';
import { TypeormEntityRepository } from '../../src';
import { FolderEntity } from './folder';

export class FolderRepository extends TypeormEntityRepository<FolderEntity> {
    constructor(repository: Repository<FolderEntity>) {
        super(repository, {
            alias: 'folder',
            target: FolderEntity,
            entity: 'folder',
        });
    }
}
