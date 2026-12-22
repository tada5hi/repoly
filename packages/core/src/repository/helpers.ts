/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import { isObject } from '@ebec/core';
import type {
    FiltersBuildInput,
    ICondition,
    IFilters,
    IQuery,
    QueryBuildInput,
} from '@rapiq/core';
import {
    Filter,
    FilterCompoundOperator,
    FilterFieldOperator,
    Filters,
    defineFilters,
    defineQuery,
    isCondition,
    isFilter,
    isFilters,
    isQuery,
} from '@rapiq/core';
import type { ObjectLiteral } from './types';

function assertOperand(field: string, value: unknown): void {
    if (typeof value === 'undefined' || (Array.isArray(value) && value.includes(undefined))) {
        throw new TypeError(`The condition on ${field} is undefined.`);
    }
}

/**
 * Refuse what rapiq reads as null (an `undefined` operand) or drops (a group
 * without a condition). An empty AND is true, which changes nothing as long as
 * only ANDs hold it (`isConjunct`).
 */
function assertCondition(condition: ICondition | undefined, prefix: string = '', isConjunct: boolean = true): void {
    if (!condition) {
        throw new TypeError('A condition of a group is undefined.');
    }

    if (isFilters(condition)) {
        const isAnd = isConjunct && condition.operator === FilterCompoundOperator.AND;

        if (condition.value.length === 0 && !isAnd) {
            throw new TypeError(`The group ${condition.operator} holds no condition.`);
        }

        for (const child of condition.value) {
            assertCondition(child, prefix, isAnd);
        }

        return;
    }

    // a custom condition is refused by the adapter
    if (!isFilter(condition)) {
        return;
    }

    const field = `${prefix}${condition.field}`;

    if (isCondition(condition.value)) {
        assertCondition(condition.value, `${field}.`, false);
    } else {
        assertOperand(field, condition.value);
    }
}

/** Refuse what `defineFilters` drops from a record: an `undefined` value and an object without a key. */
function assertRecord(input: ObjectLiteral, path: string = ''): void {
    for (const [key, value] of Object.entries(input)) {
        // an operator belongs to the field that holds it
        const isOperator = key.startsWith('$');
        const field = isOperator || !path ? path || key : `${path}.${key}`;

        assertOperand(field, value);

        if (isCondition(value)) {
            assertCondition(value, `${field}.`, false);
        } else if (isObject(value) && !Array.isArray(value) && !(value instanceof Date) && !(value instanceof RegExp)) {
            if (Object.keys(value).length === 0) {
                throw new TypeError(`The condition on ${field} is empty.`);
            }

            assertRecord(value, field);
        }
    }
}

/**
 * The filters of a `where` of the contract, for an implementation of it.
 * `defineFilters` of rapiq drops what is `undefined` or empty, which would
 * widen the read: it is refused here.
 *
 * @throws TypeError when an operand is `undefined`, or a group or an object
 * holds no condition.
 */
export function defineEntityFilters<T extends ObjectLiteral = ObjectLiteral>(
    where: FiltersBuildInput<T> | ICondition,
): IFilters {
    if (isCondition(where)) {
        assertCondition(where);
    } else {
        assertRecord(where);
    }

    return defineFilters<T>(where);
}

/**
 * The query of a `findMany` of the contract, for an implementation of it. The
 * filters of a build input are checked by `defineEntityFilters`, a ready query
 * is answered as it is.
 */
export function defineEntityQuery<T extends ObjectLiteral = ObjectLiteral>(
    input: QueryBuildInput<T> | IQuery = {},
): IQuery {
    if (isQuery(input)) {
        return input;
    }

    const { filters } = input;

    return defineQuery<T>(typeof filters === 'undefined' ? input : { ...input, filters: defineEntityFilters<T>(filters) });
}

function dropUnmatchable(
    condition: ICondition,
    primaryColumn: string,
    isMatchable: (value: unknown) => boolean,
): ICondition | undefined {
    if (isFilters(condition, FilterCompoundOperator.AND)) {
        const children: ICondition[] = [];

        for (const child of condition.value) {
            const next = dropUnmatchable(child, primaryColumn, isMatchable);

            if (!next) {
                return undefined;
            }

            children.push(next);
        }

        const isUnchanged = children.every((child, index) => child === condition.value[index]);

        return isUnchanged ?
            condition :
            new Filters(condition.operator, children, { preserved: condition.preserved });
    }

    if (!isFilter(condition) || condition.field !== primaryColumn) {
        return condition;
    }

    const {
        field, 
        operator, 
        value, 
    } = condition;

    if (operator === FilterFieldOperator.EQUAL) {
        return isMatchable(value) ? condition : undefined;
    }

    if (operator !== FilterFieldOperator.IN || !Array.isArray(value)) {
        return condition;
    }

    const values = value.filter((el) => isMatchable(el));

    if (values.length === 0) {
        return undefined;
    }

    return values.length === value.length ?
        condition :
        new Filter(operator, field, values, { preserved: condition.preserved });
}

/**
 * Drop the ids no row can have from the filters, for an implementation of the
 * contract. Undefined when the filters require such an id: they match nothing.
 * Checked before the query, every database answers the same: postgres refuses
 * to parse a malformed uuid, where sqlite and mysql compare and miss.
 *
 * Only what every row has to match is read, the conditions of the root AND and
 * the ANDs in it. `primaryColumn` is the single primary column of the entity;
 * undefined, with a composite key, nothing is dropped.
 */
export function dropUnmatchableIds(
    filters: IFilters,
    primaryColumn: string | undefined,
    isId: (value: string) => boolean,
): IFilters | undefined {
    if (typeof primaryColumn === 'undefined') {
        return filters;
    }

    const output = dropUnmatchable(filters, primaryColumn, (value) => typeof value !== 'string' || isId(value));

    return output && defineFilters(output);
}
