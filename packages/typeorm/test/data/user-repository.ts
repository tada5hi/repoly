/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import type { IQuery } from '@rapiq/core';
import type { EntityRepositoryLookupOptions } from '@repoly/core';
import type { EntityManager, Repository, SelectQueryBuilder } from 'typeorm';
import type { TypeormEntityRepositoryOptions } from '../../src';
import { TypeormEntityRepository } from '../../src';
import { UserEntity } from './user';

/** Marks the entities it extends, and serves query reads the active users only. */
export class UserRepository extends TypeormEntityRepository<UserEntity> {
    readonly removed: string[] = [];

    constructor(
        repository: Repository<UserEntity>,
        options: Partial<TypeormEntityRepositoryOptions> = {},
    ) {
        super(repository, {
            alias: 'user',
            target: UserEntity,
            entity: 'user',
            scopeProperties: ['tenantId'],
            ...options,
        });
    }

    get manager(): EntityManager {
        return this.repository.manager;
    }

    async findOneByQuery(
        idOrName: string,
        query?: IQuery,
        options?: EntityRepositoryLookupOptions,
    ): Promise<UserEntity | null> {
        return this.findOneWithQuery(idOrName, query, options);
    }

    async write<O>(fn: () => Promise<O>): Promise<O> {
        return this.persist(fn);
    }

    protected override applyScope(qb: SelectQueryBuilder<UserEntity>): void {
        qb.andWhere('user.status = :status', { status: 'active' });
    }

    protected override async extendOne(entity: UserEntity): Promise<void> {
        entity.extended = 'one';
    }

    protected override async extendMany(entities: UserEntity[]): Promise<void> {
        for (const entity of entities) {
            entity.extended = 'many';
        }
    }

    protected override async beforeRemove(entity: UserEntity): Promise<void> {
        this.removed.push(entity.id);
    }
}
