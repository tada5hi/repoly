/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import type { IQuery } from '@rapiq/core';
import { defineSchema } from '@rapiq/core';
import type { EntityManager, Repository } from 'typeorm';
import type { AttributeStore, AttributeStoreWriteOptions, TypeormEntityRepositoryOptions } from '../../src';
import { TypeormEntityRepository, defineAttributeKeyResolvers, saveWithAttributeStore } from '../../src';
import { AccountEntity } from './account';
import { AccountAttributeEntity } from './account-attribute';

export const ACCOUNT_CUSTOM_KEYS_MAX = 5;

export const ACCOUNT_ATTRIBUTE_STORE: AttributeStore = {
    target: AccountAttributeEntity,
    foreignKey: 'accountId',
    properties: ['locale', 'theme', 'secret'],
    attributes: true,
    unhashed: ['secret'],
    scopeProperties: ['tenantId'],
    customKeysMax: ACCOUNT_CUSTOM_KEYS_MAX,
};

/** Every internal row is a property, and every key of a write that is no column. */
export const ACCOUNT_OPEN_STORE: AttributeStore = {
    target: AccountAttributeEntity,
    foreignKey: 'accountId',
    properties: 'all',
};

export const accountSchema = defineSchema<AccountEntity>({ name: 'account' });

export const ACCOUNT_KEY_RESOLVERS = defineAttributeKeyResolvers({ account: ACCOUNT_ATTRIBUTE_STORE });

export class AccountRepository extends TypeormEntityRepository<AccountEntity> {
    constructor(
        repository: Repository<AccountEntity>,
        options: Partial<TypeormEntityRepositoryOptions> = {},
    ) {
        super(repository, {
            alias: 'account',
            target: AccountEntity,
            entity: 'account',
            requiredProperties: ['id'],
            attributes: ACCOUNT_ATTRIBUTE_STORE,
            query: { schema: accountSchema, keyResolvers: ACCOUNT_KEY_RESOLVERS },
            ...options,
        });
    }

    get manager(): EntityManager {
        return this.repository.manager;
    }

    async findOneByQuery(idOrName: string, query?: IQuery): Promise<AccountEntity | null> {
        return this.findOneWithQuery(idOrName, query);
    }

    /** A save that deletes the properties it does not carry. */
    async saveReplacing(entity: AccountEntity, replace: AttributeStoreWriteOptions['replace'] = true): Promise<AccountEntity> {
        return this.persist(() => saveWithAttributeStore(
            this.repository,
            this.options.attributes!,
            entity,
            { replace },
        ));
    }
}
