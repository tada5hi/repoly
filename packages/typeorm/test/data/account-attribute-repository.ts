/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import type { IQuery } from '@rapiq/core';
import type { EntityManager, Repository } from 'typeorm';
import type { TypeormAttributeRepositoryOptions } from '../../src';
import { TypeormAttributeRepository } from '../../src';
import { AccountAttributeEntity } from './account-attribute';
import { ACCOUNT_ATTRIBUTE_STORE } from './account-repository';

export class AccountAttributeRepository extends TypeormAttributeRepository<AccountAttributeEntity> {
    constructor(
        repository: Repository<AccountAttributeEntity>,
        options: Partial<TypeormAttributeRepositoryOptions> = {},
    ) {
        super(repository, {
            alias: 'accountAttribute',
            target: AccountAttributeEntity,
            entity: 'account attribute',
            store: ACCOUNT_ATTRIBUTE_STORE,
            ...options,
        });
    }

    get manager(): EntityManager {
        return this.repository.manager;
    }

    async findOneByQuery(id: string, query?: IQuery): Promise<AccountAttributeEntity | null> {
        return this.findOneWithQuery(id, query);
    }
}
