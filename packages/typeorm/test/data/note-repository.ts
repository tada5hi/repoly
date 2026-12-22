/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import { SchemaRegistry, defineSchema } from '@rapiq/core';
import type { Repository } from 'typeorm';
import { TypeormEntityRepository } from '../../src';
import { ACCOUNT_KEY_RESOLVERS, accountSchema } from './account-repository';
import { NoteEntity } from './note';

const noteSchema = defineSchema<NoteEntity>({ name: 'note', schemaMapping: { account: 'account' } });

const registry = new SchemaRegistry();

registry.add(accountSchema);
registry.add(noteSchema);

export class NoteRepository extends TypeormEntityRepository<NoteEntity> {
    constructor(repository: Repository<NoteEntity>) {
        super(repository, {
            alias: 'note',
            target: NoteEntity,
            entity: 'note',
            nameProperty: false,
            requiredProperties: ['id'],
            query: {
                schema: noteSchema,
                registry,
                keyResolvers: ACCOUNT_KEY_RESOLVERS,
            },
        });
    }
}
