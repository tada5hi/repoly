/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import type { AttributeValue } from '@repoly/core';
import type { EntityManager, Repository } from 'typeorm';
import type { AttributeStore } from '../../src';
import { TypeormEntityRepository } from '../../src';
import { GroupEntity } from './group';
import { GroupAttributeEntity } from './group-attribute';

export const GROUP_CUSTOM_KEYS_MAX = 3;

export const GROUP_ATTRIBUTE_STORE: AttributeStore = {
    target: GroupAttributeEntity,
    foreignKey: 'groupId',
    attributes: true,
    customKeysMax: GROUP_CUSTOM_KEYS_MAX,
};

export type Group = GroupEntity & { attributes?: Record<string, AttributeValue | undefined> };

/** A parent whose write of attribute rows alone updates no row of its own. */
export class GroupRepository extends TypeormEntityRepository<Group> {
    constructor(repository: Repository<Group>) {
        super(repository, {
            alias: 'group',
            target: GroupEntity,
            entity: 'group',
            attributes: GROUP_ATTRIBUTE_STORE,
        });
    }

    get manager(): EntityManager {
        return this.repository.manager;
    }
}
