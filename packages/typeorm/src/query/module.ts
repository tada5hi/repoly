/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import { TypeormAdapter } from '@rapiq/adapter-typeorm';
import type { IQuery } from '@rapiq/core';
import {
    Field,
    FieldOperator,
    Fields,
    Query,
} from '@rapiq/core';
import type { ObjectLiteral } from '@repoly/core';
import type { SelectQueryBuilder } from 'typeorm';
import type { ApplyQueryOptions, ApplyQueryOutput, FetchManyOutput } from './types';

/**
 * Add the columns to a projection. A field the query holds already keeps its
 * condition, but is no longer internal, which would remove it after the fetch.
 */
function requireFields(query: IQuery, columns: string[]): IQuery {
    const fields = query.fields.value;
    const isIncluded = (name?: string) => fields.some((field) => (
        field.operator !== FieldOperator.EXCLUDE && (!name || field.name === name)
    ));

    // without a projection every column is read, and a field would narrow that
    if (columns.length === 0 || !isIncluded()) {
        return query;
    }

    return new Query({
        fields: new Fields([
            ...fields.map((field) => (field.internal && columns.includes(field.name) ?
                new Field(field.name, field.operator, field.condition, field.nameSuffixCondition) :
                field)),
            ...columns
                .filter((column) => !isIncluded(column))
                .map((column) => new Field(column)),
        ]),
        filters: query.filters,
        relations: query.relations,
        pagination: query.pagination,
        sorts: query.sorts,
        groups: query.groups,
        aggregates: query.aggregates,
    });
}

/** Select the required columns that a read of every column leaves out (`select: false`). */
function selectHiddenColumns(queryBuilder: SelectQueryBuilder<any>, columns: string[]): void {
    const { alias, expressionMap } = queryBuilder;

    for (const name of columns) {
        const column = expressionMap.mainAlias?.metadata.findColumnWithPropertyPath(name);

        if (!column) {
            throw new TypeError(`The required column ${name} is no column of ${alias}.`);
        }

        if (!column.isSelect) {
            queryBuilder.addSelect(`${alias}.${name}`);
        }
    }
}

/**
 * Apply a decoded rapiq query to a query builder. The allow-lists, defaults
 * and bounds of a schema were applied when the query was decoded.
 *
 * On a builder that groups by the primary key of its root, every join adds the
 * primary columns of the joined entity to the grouping.
 *
 * A field condition can not go into the statement, so the column is selected
 * for every row: fetch through `fetchMany` or `fetchOne`, which hide it.
 */
export function applyQuery(
    queryBuilder: SelectQueryBuilder<any>,
    query: IQuery = new Query(),
    options: ApplyQueryOptions = {},
): ApplyQueryOutput {
    const { requiredColumns = [], ...adapterOptions } = options;

    // before the adapter runs: it removes a column again that it selected itself
    selectHiddenColumns(queryBuilder, requiredColumns);

    const adapter = new TypeormAdapter({
        ...adapterOptions,
        queryBuilder,
        relations: {
            onJoin: (_path, alias, qb) => {
                if (qb.expressionMap.groupBys.length === 0) {
                    return;
                }

                for (const column of qb.expressionMap.findAliasByName(alias).metadata.primaryColumns) {
                    qb.addGroupBy(`${alias}.${column.propertyPath}`);
                }
            },
        },
    });

    const { pagination, complete } = adapter.execute(requireFields(query, requiredColumns));

    return { pagination, complete };
}

/**
 * Fetch the rows of a builder `applyQuery` prepared, with their total. Rows
 * leave a query read through here or `fetchOne` only: any other fetch skips
 * `complete` and ships what a field condition denies.
 */
export async function fetchMany<T extends ObjectLiteral>(
    queryBuilder: SelectQueryBuilder<T>,
    complete: ApplyQueryOutput['complete'],
): Promise<FetchManyOutput<T>> {
    const [data, total] = await queryBuilder.getManyAndCount();

    await complete(data);

    return { data, total };
}

/** The single-row counterpart of `fetchMany`. */
export async function fetchOne<T extends ObjectLiteral>(
    queryBuilder: SelectQueryBuilder<T>,
    complete: ApplyQueryOutput['complete'],
): Promise<T | null> {
    const entity = await queryBuilder.getOne();

    if (entity) {
        await complete([entity]);
    }

    return entity;
}
