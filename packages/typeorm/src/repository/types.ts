/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import type { EntityRepositoryLockMode, ObjectLiteral } from '@repoly/core';
import type { EntityTarget } from 'typeorm';
import type { AttributeStore } from '../attribute/store/types';
import type { TypeormQueryOptions } from '../query';

export type TypeormEntityRepositoryOptions = {
    /** The query builder alias every statement of the repository uses. */
    alias: string,
    /** The entity class, for join column and uniqueness checks. */
    target: EntityTarget<ObjectLiteral>,
    /** The word for the entity in the message of a conflict (`The <entity> already exists.`). */
    entity: string,
    /**
     * The column a lookup by name matches. `false`: the entity has no name,
     * `findOneByName` answers null and `findOneByIdOrName` is a lookup by the
     * primary key.
     * default: 'name', or `false` when the entity has no such column
     */
    nameColumn?: string | false,
    /**
     * The columns the `scope` of a lookup by name may hold. Any other one
     * throws, so a typo can not widen a lookup. default: []
     */
    scopeColumns?: string[],
    /**
     * Columns every query read (`findMany`, `findOneWithQuery`) selects and
     * leaves on the row, whatever the projection of the query names: what a
     * check on the row reads. A field condition of the query still hides its
     * value. Name at least the primary columns: without a required column, a
     * projection that names only fields of a relation loses the row. default: []
     */
    requiredColumns?: string[],
    /** The rapiq schema of the entity and what serves its keys. */
    query?: TypeormQueryOptions,
    /**
     * The attribute store of the entity: key-value rows of a side table,
     * served as properties and as a map of the entity. A query read loads the
     * keys it requests through `query.keyResolvers`
     * (`defineAttributeKeyResolvers`), which the store does not register.
     */
    attributes?: AttributeStore,
    /**
     * Whether a value can be one of the single primary column. A lookup by any
     * other one answers null before the query, which a database may refuse to
     * run (postgres with a malformed uuid). A composite key is not checked.
     * default: `isUUID` of `@repoly/core`
     */
    isId?: (value: string) => boolean,
    /**
     * Lock taken by single-row reads. `transaction` sets it on the instance it
     * hands its callback (see `TypeormEntityRepository.withManager`); do not
     * pass it yourself, a locking read outside of a transaction throws.
     * default: 'none'
     */
    lock?: EntityRepositoryLockMode,
};
