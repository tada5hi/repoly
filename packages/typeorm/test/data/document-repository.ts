/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import type { Repository } from 'typeorm';
import { TypeormEntityRepository } from '../../src';
import { DocumentEntity } from './document';

export class DocumentRepository extends TypeormEntityRepository<DocumentEntity> {
    constructor(repository: Repository<DocumentEntity>) {
        super(repository, {
            alias: 'document',
            target: DocumentEntity,
            entity: 'document',
        });
    }
}
