/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import type { IQuery } from '@rapiq/core';
import type { EntityManager, Repository } from 'typeorm';
import { TypeormAttributeRepository } from '../../src';
import { AccountAttributeEntity } from './account-attribute';
import { ACCOUNT_CUSTOM_KEYS_MAX } from './account-repository';

export class AccountAttributeRepository extends TypeormAttributeRepository<AccountAttributeEntity> {
    constructor(repository: Repository<AccountAttributeEntity>) {
        super(repository, {
            alias: 'accountAttribute',
            target: AccountAttributeEntity,
            entity: 'account attribute',
            foreignKey: 'accountId',
            customKeysMax: ACCOUNT_CUSTOM_KEYS_MAX,
        });
    }

    get manager(): EntityManager {
        return this.repository.manager;
    }

    async findOneByQuery(id: string, query?: IQuery): Promise<AccountAttributeEntity | null> {
        return this.findOneWithQuery(id, query);
    }
}
