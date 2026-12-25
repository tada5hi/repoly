/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import type { TypeormAdapterOptions } from '@rapiq/adapter-typeorm';
import type { EntityRepositoryPaginationMeta, ObjectLiteral } from 'repoly';

/** What rapiq knows of the entity a query runs on. Without a schema it runs schema-less. */
export type TypeormQueryOptions = Pick<TypeormAdapterOptions, 'schema' | 'registry' | 'keyResolvers'> & {
    /**
     * Full paths (`name`, `references.refId`) whose text a filter compares by the
     * collation of the column, instead of folded through `lower()`, which no
     * plain index of the column serves. `true` for every path, as `findOneBy`
     * and `findManyBy` compare; `false` for none. default: []
     */
    caseSensitive?: string[] | boolean,
};

export type ApplyQueryOptions = TypeormQueryOptions & {
    /** See `TypeormEntityRepositoryOptions.requiredProperties`. */
    requiredProperties?: string[],
};

export type ApplyQueryOutput = {
    /** The pagination applied to the builder. */
    pagination: EntityRepositoryPaginationMeta,
    /**
     * Finishes fetched rows in place: loads the keys a resolver serves, hides
     * what a field condition denies and removes the columns selected for the
     * server alone. `fetchMany` and `fetchOne` call it.
     */
    complete: (entities: ObjectLiteral[]) => Promise<void>,
};

export type FetchManyOutput<T> = {
    data: T[],
    /** Number of matching rows before the pagination. */
    total: number,
};
