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
import type { EntityRepositoryChunkOptions, EntityRepositoryMergeOptions, ObjectLiteral } from './types';

function assertOperand(field: string, value: unknown): void {
    if (typeof value === 'undefined' || (Array.isArray(value) && value.includes(undefined))) {
        throw new TypeError(`The condition on ${field} is undefined.`);
    }
}

/** Whether a value is a plain object, by the prototype: one of another realm counts. */
function isRecord(value: unknown): value is ObjectLiteral {
    if (!isObject(value)) {
        return false;
    }

    const prototype = Object.getPrototypeOf(value);

    return prototype === null || Object.getPrototypeOf(prototype) === null;
}

/**
 * Refuse an operand that looks like operators (`{ $ne: 'a' }`), which came
 * unchecked from outside. No adapter reads it as operators, but each database
 * does something else with it. Another object is the document of a JSON column.
 */
function assertNoOperators(field: string, value: unknown): void {
    const holdsOperators = [value].flat().some((el) => (
        isRecord(el) && Object.keys(el).some((key) => key.startsWith('$'))
    ));

    if (holdsOperators) {
        throw new TypeError(`The value of the condition on ${field} holds operators.`);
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
        assertNoOperators(field, condition.value);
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
 * widen the read: it is refused here. Every `where` of the contract is
 * normalised here and nowhere else.
 *
 * Meant for implementers of `IEntityRepository`; a caller passes its `where`
 * to the repository.
 *
 * @throws TypeError when the input is neither a condition nor a plain object,
 * an operand is `undefined` or looks like operators, or a group or an object
 * holds no condition.
 */
export function defineEntityFilters<T extends ObjectLiteral = ObjectLiteral>(
    where: FiltersBuildInput<T> | ICondition,
): IFilters {
    if (isCondition(where)) {
        assertCondition(where);

        return defineFilters<T>(where);
    }

    // without a key of its own it would match every row: a Map, a promise nobody awaited
    if (!isRecord(where)) {
        throw new TypeError('The condition is neither a plain object nor a built condition.');
    }

    assertRecord(where);

    const filters = defineFilters<T>(where);

    assertCondition(filters);

    return filters;
}

/** Whether a condition is true for every row: an AND that holds nothing but such ANDs. */
function isUnconditional(condition: ICondition): boolean {
    return isFilters(condition, FilterCompoundOperator.AND) && condition.value.every((child) => isUnconditional(child));
}

/**
 * The filters of a `removeManyBy` of the contract, for an implementation of
 * it: the ones of `defineEntityFilters`, refused when they name no condition.
 *
 * Meant for implementers of `IEntityRepository`.
 *
 * @throws TypeError as `defineEntityFilters`, and when the input matches
 * every row for lack of a condition.
 */
export function defineEntityRemovalFilters<T extends ObjectLiteral = ObjectLiteral>(
    where: FiltersBuildInput<T> | ICondition,
): IFilters {
    const filters = defineEntityFilters<T>(where);

    if (isUnconditional(filters)) {
        throw new TypeError('The condition of a removal is empty.');
    }

    return filters;
}

/**
 * The key an `upsert` matches a stored entity by, the primary key without a
 * `by`. The order of the properties does not matter.
 *
 * Meant for implementers of `IEntityRepository`.
 *
 * @throws TypeError when `by` is neither the primary key nor a unique key.
 */
export function resolveUpsertKey(
    by: string[] | undefined,
    primaryProperties: readonly string[],
    uniqueProperties: readonly (readonly string[])[],
): string[] {
    const keys = [primaryProperties, ...uniqueProperties].filter((key) => key.length > 0);
    const key = typeof by === 'undefined' ?
        keys.find((el) => el === primaryProperties) :
        keys.find((el) => el.length === by.length && el.every((property) => by.includes(property)));

    if (!key) {
        throw new TypeError(by ?
            `The properties ${by.join(', ') || '(none)'} are no declared key of the entity.` :
            'The entity has no primary key.');
    }

    return [...key];
}

/**
 * The query of a `findMany` of the contract, for an implementation of it. The
 * filters of a build input are checked by `defineEntityFilters`, a ready query
 * is answered as it is.
 *
 * Meant for implementers of `IEntityRepository`; a caller passes its input to
 * `findMany`.
 *
 * @throws TypeError when the input is neither a query nor a plain object.
 */
export function defineEntityQuery<T extends ObjectLiteral = ObjectLiteral>(
    input: QueryBuildInput<T> | IQuery = {},
): IQuery {
    if (isQuery(input)) {
        return input;
    }

    if (!isRecord(input)) {
        throw new TypeError('The query is neither a plain object nor a built query.');
    }

    const { filters } = input;

    return defineQuery<T>(typeof filters === 'undefined' ? input : { ...input, filters: defineEntityFilters<T>(filters) });
}

function dropUnmatchable(
    condition: ICondition,
    primaryProperty: string,
    isMatchable: (value: unknown) => boolean,
): ICondition | undefined {
    if (isFilters(condition, FilterCompoundOperator.AND)) {
        const children: ICondition[] = [];

        for (const child of condition.value) {
            const next = dropUnmatchable(child, primaryProperty, isMatchable);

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

    if (!isFilter(condition) || condition.field !== primaryProperty) {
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
 * the ANDs in it. `primaryProperty` is the single primary property of the entity;
 * undefined, with a composite key, nothing is dropped.
 *
 * Meant for implementers of `IEntityRepository`, on the filters
 * `defineEntityFilters` answers.
 */
export function dropUnmatchableIds(
    filters: IFilters,
    primaryProperty: string | undefined,
    isId: (value: string) => boolean,
): IFilters | undefined {
    if (typeof primaryProperty === 'undefined') {
        return filters;
    }

    const output = dropUnmatchable(filters, primaryProperty, (value) => typeof value !== 'string' || isId(value));

    return output && defineFilters(output);
}

/**
 * Rows a statement can name on every database: better-sqlite3 refuses an
 * expression of more than 1000 conditions.
 */
const CHUNK_SIZE_MAX = 900;

/**
 * The most rows `saveMany`, `removeMany` and `upsertMany` write per statement, 900 for a
 * larger option.
 *
 * Meant for implementers of `IEntityRepository`.
 *
 * @throws TypeError when the option is no positive integer.
 */
export function resolveChunkSize({ chunkSize = 500 }: EntityRepositoryChunkOptions = {}): number {
    if (!Number.isSafeInteger(chunkSize) || chunkSize < 1) {
        throw new TypeError(`The chunk size ${chunkSize} is no positive integer.`);
    }

    return Math.min(chunkSize, CHUNK_SIZE_MAX);
}

/** The values of a key as text. The same for a number and its text, and for an object whatever the order of its keys. */
function encodeKey(values: unknown[]): string {
    return JSON.stringify(values, (_, value) => {
        if (typeof value === 'bigint' || typeof value === 'number') {
            return `${value}`;
        }

        return isObject(value) && !Array.isArray(value) ?
            Object.fromEntries(Object.entries(value).sort(([a], [b]) => (a < b ? -1 : 1))) :
            value;
    }).toLowerCase();
}

/**
 * The entities of an `upsertMany`, in their order, as the statements that
 * write them: each holds at most `size` entities and none twice of one key,
 * which a database refuses in one statement (postgres). So the last entity
 * of a key is written last. Text is folded: an equal key of another case may be one
 * to the database (a uuid, a collation), as the number and the text of a bigint are, and one statement more does no harm.
 *
 * `readKey` answers the values of the key. One with an unset value equals
 * none. Undefined for a key that is not known before the write (a default the
 * database computes): it may equal any other one, so its entity is written alone.
 *
 * Meant for implementers of `IEntityRepository`.
 */
export function splitUpsertEntities<T>(entities: T[], size: number, readKey: (entity: T) => unknown[] | undefined): T[][] {
    const output: T[][] = [];
    let keys = new Set<string>();
    let isAlone = false;

    for (const entity of entities) {
        const values = readKey(entity);

        if (!values || isAlone) {
            isAlone = !values;
            output.push([entity]);
            keys = new Set(values ? [encodeKey(values)] : []);

            continue;
        }

        const isUnset = values.some((value) => value === null || typeof value === 'undefined');
        const key = encodeKey(values);
        const current = output.at(-1);

        if (!current || current.length >= size || (!isUnset && keys.has(key))) {
            output.push([entity]);
            keys = new Set();
        } else {
            current.push(entity);
        }

        if (!isUnset) {
            keys.add(key);
        }
    }

    return output;
}

/**
 * Whether a key names one property of an entity. A path does not, and
 * `__proto__` is refused whatever the implementation stores: assigned to an
 * object, it replaces the prototype.
 */
function isPropertyName(key: string): boolean {
    return key !== '__proto__' && !key.includes('.');
}

/**
 * The properties an `updateById` sets, without the ones that are `undefined`.
 * `isProperty` answers whether the entity itself stores a property and an
 * update may set it: not for the primary property, a relation or a key stored
 * elsewhere. Only a name it accepts may reach a statement.
 *
 * Meant for implementers of `IEntityRepository`.
 *
 * A value that is a function is refused: an implementation may run it in
 * place of storing it (typeorm reads one as a raw SQL expression).
 *
 * @throws TypeError when the patch is no object, names a path
 * (`contact.email`), `__proto__` or a property `isProperty` refuses, or holds
 * a function as a value.
 */
export function resolveEntityPatch<T extends ObjectLiteral = ObjectLiteral>(
    patch: Partial<T>,
    isProperty: (property: string) => boolean,
): ObjectLiteral {
    if (!isObject(patch) || Array.isArray(patch)) {
        throw new TypeError('The patch is no object.');
    }

    const entries = Object.entries(patch).filter(([, value]) => typeof value !== 'undefined');
    const refused = entries.find(([property]) => !isPropertyName(property) || !isProperty(property));

    if (refused) {
        throw new TypeError(`The patch names ${JSON.stringify(refused[0])}, which is no stored property of the entity an update can set.`);
    }

    const executable = entries.find(([, value]) => typeof value === 'function');

    if (executable) {
        throw new TypeError(`The value of ${executable[0]} in the patch is a function.`);
    }

    return Object.fromEntries(entries);
}

/** The data `merge` applies: with `{ undefined: 'clear' }` each `undefined` becomes `null`, but for a primary property. */
export function resolveMergeData<T extends ObjectLiteral>(
    data: Partial<T>,
    options: EntityRepositoryMergeOptions = {},
    primaryProperties: string[] = [],
): Partial<T> {
    if (options.undefined !== 'clear') {
        return data;
    }

    return Object.fromEntries(Object.entries(data).map(([property, value]) => [
        property,
        typeof value === 'undefined' && !primaryProperties.includes(property) ? null : value,
    ])) as Partial<T>;
}
