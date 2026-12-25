/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import { TypeormAdapter } from '@rapiq/adapter-typeorm';
import type { IQuery, QueryContext } from '@rapiq/core';
import {
    Field,
    FieldOperator,
    Fields,
    Pagination,
    Query,
} from '@rapiq/core';
import type { ObjectLiteral } from 'repoly';
import { EntityValidationError } from 'repoly';
import type { SelectQueryBuilder } from 'typeorm';
import type {
    ApplyQueryOptions,
    ApplyQueryOutput,
    FetchManyOutput,
    TypeormQueryOptions,
} from './types';

/** The query with some of its parts replaced. */
function replaceQueryParts(query: IQuery, parts: QueryContext): IQuery {
    return new Query({
        fields: query.fields,
        filters: query.filters,
        relations: query.relations,
        pagination: query.pagination,
        sorts: query.sorts,
        groups: query.groups,
        aggregates: query.aggregates,
        ...parts,
    });
}

/** The schema of the options, resolved through the registry when it is given by name. */
function resolveQuerySchema({ schema, registry }: Pick<TypeormQueryOptions, 'schema' | 'registry'>) {
    if (typeof schema !== 'string') {
        return schema;
    }

    const resolved = registry?.get(schema);

    if (!resolved) {
        throw new TypeError(`The schema ${JSON.stringify(schema)} is not registered${registry ? '' : ': the options hold no registry'}.`);
    }

    return resolved;
}

/**
 * Keep the page of a query within the `maxLimit` of the schema, also for a
 * query that was built in code and never decoded with it: one without a limit
 * (`undefined` or `null`) gets the bound. Without a schema, or one without a
 * `maxLimit`, the query is answered as it is.
 *
 * Under a bound the limit has to be a positive integer, as rapiq decodes one.
 * Any other value is refused and not handed on: typeorm reads a limit of 0 as
 * none, and a comparison with the bound is false for what is no number.
 *
 * @throws EntityValidationError when the limit of the query is above the
 * bound, or no positive integer.
 * @throws TypeError when the schema is given by name and the registry is
 * missing or does not hold it: the read would run without the bound.
 */
export function boundQueryPagination(
    query: IQuery,
    options: Pick<TypeormQueryOptions, 'schema' | 'registry'> = {},
): IQuery {
    const maxLimit = resolveQuerySchema(options)?.pagination.maxLimit;
    // typed as a number, but a query built in code holds whatever it was handed
    const { limit, offset }: { limit?: unknown, offset?: number } = query.pagination;

    if (typeof maxLimit === 'undefined') {
        return query;
    }

    if (typeof limit === 'undefined' || limit === null) {
        return replaceQueryParts(query, { pagination: new Pagination(maxLimit, offset) });
    }

    if (typeof limit !== 'number' || !Number.isSafeInteger(limit) || limit < 1) {
        throw new EntityValidationError('The limit of the query is no positive integer.');
    }

    if (limit > maxLimit) {
        throw new EntityValidationError(`The limit ${limit} exceeds the maximum of ${maxLimit}.`);
    }

    return query;
}

/**
 * Add the properties to a projection. A field the query holds already keeps its
 * condition, but is no longer internal, which would remove it after the fetch.
 */
function requireFields(query: IQuery, properties: string[]): IQuery {
    const fields = query.fields.value;
    const isIncluded = (name?: string) => fields.some((field) => (
        field.operator !== FieldOperator.EXCLUDE && (!name || field.name === name)
    ));

    // without a projection every column is read, and a field would narrow that
    if (properties.length === 0 || !isIncluded()) {
        return query;
    }

    return replaceQueryParts(query, {
        fields: new Fields([
            ...fields.map((field) => (field.internal && properties.includes(field.name) ?
                new Field(field.name, field.operator, field.condition, field.nameSuffixCondition) :
                field)),
            ...properties
                .filter((property) => !isIncluded(property))
                .map((property) => new Field(property)),
        ]),
    });
}

/** Select the required properties that a read of every column leaves out (`select: false`). */
function selectHiddenColumns(queryBuilder: SelectQueryBuilder<any>, properties: string[]): void {
    const { alias, expressionMap } = queryBuilder;

    for (const name of properties) {
        const column = expressionMap.mainAlias?.metadata.findColumnWithPropertyPath(name);

        if (!column) {
            throw new TypeError(`The required property ${name} is no column of ${alias}.`);
        }

        if (!column.isSelect) {
            queryBuilder.addSelect(`${alias}.${name}`);
        }
    }
}

/**
 * Apply a decoded rapiq query to a query builder. The allow-lists, defaults
 * and bounds of a schema were applied when the query was decoded; for the
 * `maxLimit` of a query that was not, see `boundQueryPagination`.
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
    const {
        requiredProperties = [], 
        caseSensitive, 
        ...adapterOptions 
    } = options;

    // before the adapter runs: it removes a column again that it selected itself
    selectHiddenColumns(queryBuilder, requiredProperties);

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

    const { pagination, complete } = adapter.execute(
        requireFields(query, requiredProperties),
        { caseSensitive },
    );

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
