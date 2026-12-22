/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import type { ObjectLiteral, Repository } from 'typeorm';
import type { AttributeStoreWriteOptions } from '../write/types';

export type AttributeStoreSaveOptions<T extends ObjectLiteral = ObjectLiteral> = AttributeStoreWriteOptions & {
    /**
     * The write of the parent row, on a repository of the transaction.
     * default: `repository.save(entity)`
     */
    write?: (repository: Repository<T>, entity: T) => Promise<T>,
    /**
     * The write inserts the entity: there is no stored row to lock or to
     * compare, also when the entity carries an id. default: false
     */
    insert?: boolean,
};
