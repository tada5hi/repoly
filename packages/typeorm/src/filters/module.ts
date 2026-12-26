/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import { FiltersVisitor } from '@rapiq/adapter-sql';
import { RelationsAdapter } from '@rapiq/adapter-typeorm';
import type { ICondition, IFilters } from '@rapiq/core';
import {
    ITSELF,
    isCondition,
    isFilter,
    isFilters,
} from '@rapiq/core';
import type { EntityMetadata, SelectQueryBuilder } from 'typeorm';
import { EntityPropertyNotFoundError } from 'typeorm';
import { WhereFiltersAdapter } from './adapter';
import type { ApplyFiltersOptions } from './types';

/**
 * Whether a path goes through a relation, which takes a join. Resolved as the
 * adapter does: an embedded column and the key of a relation are columns of
 * the entity.
 */
function isRelationPath(metadata: EntityMetadata, path: string): boolean {
    let current = metadata;
    let segments = path.split('.');

    while (!current.findColumnWithPropertyPath(segments.join('.'))) {
        const relation = segments[0] && current.findRelationWithPropertyPath(segments[0]);

        if (!relation || segments.length === 1) {
            throw new EntityPropertyNotFoundError(path, metadata);
        }

        current = relation.inverseEntityMetadata;
        segments = segments.slice(1);
    }

    return segments.length < path.split('.').length;
}

function assertFields(
    condition: ICondition,
    metadata: EntityMetadata,
    options: ApplyFiltersOptions,
    prefix: string = '',
): void {
    if (isFilters(condition)) {
        condition.value.forEach((child) => assertFields(child, metadata, options, prefix));

        return;
    }

    // the adapter refuses both: a custom condition, and an element itself
    if (!isFilter(condition) || condition.field === ITSELF) {
        return;
    }

    const field = `${prefix}${condition.field}`;

    if (isCondition(condition.value)) {
        assertFields(condition.value, metadata, options, `${field}.`);

        return;
    }

    if (isRelationPath(metadata, field) && options.singleTable) {
        throw new TypeError(`The condition on ${field} needs a join, which a locking read and a removal can not take.`);
    }
}

/**
 * Apply the filters of `findOneBy` and `findManyBy` to a query builder of the
 * entity. No schema and no key resolver takes part: the fields are the columns
 * of the entity and of its relations, and any other one throws.
 *
 * Text is compared by the collation of the column, not folded: `lower()`
 * would match more rows than the value names, and use no plain index.
 *
 * A relation is joined and not selected, also one to many: typeorm answers an
 * entity once, however many rows of the join match.
 */
export function applyFilters(
    queryBuilder: SelectQueryBuilder<any>,
    filters: IFilters,
    options: ApplyFiltersOptions = {},
): void {
    assertFields(filters, queryBuilder.expressionMap.mainAlias!.metadata, options);

    const relations = new RelationsAdapter(queryBuilder);
    const adapter = new WhereFiltersAdapter(queryBuilder, relations);

    filters.accept(new FiltersVisitor(adapter, { caseSensitive: true }));

    relations.execute();
    adapter.execute();
}
