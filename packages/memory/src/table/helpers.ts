/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import type { ObjectLiteral } from 'repoly';

/** A value as JSON can tell it from any other: the order of the keys of an object does not matter. */
function encodeValue(value: unknown): unknown {
    // JSON has none in a list, and writes null
    if (typeof value === 'undefined') {
        return { undefined: null };
    }

    if (value instanceof Date) {
        return { date: value.getTime() };
    }

    if (typeof value === 'bigint' || (typeof value === 'number' && !Number.isFinite(value))) {
        return { [typeof value]: String(value) };
    }

    if (Array.isArray(value)) {
        return value.map(encodeValue);
    }

    if (typeof value === 'object' && value !== null) {
        const entries = Object.entries(value).map(([key, child]) => [key, encodeValue(child)] as const);

        return { object: entries.sort(([a], [b]) => (a < b ? -1 : 1)) };
    }

    return value;
}

/** The value of a property, or of a path into a nested one (`source.runId`). */
export function readProperty(row: ObjectLiteral, property: string): unknown {
    if (property in row || !property.includes('.')) {
        return row[property];
    }

    return property.split('.').reduce<any>((value, name) => value?.[name], row);
}

/** The values of some properties as one string, equal for equal values. An unset one equals an unset one. */
export function encodeValues(row: ObjectLiteral, properties: string[]): string {
    return JSON.stringify(properties.map((property) => encodeValue(readProperty(row, property) ?? null)));
}

/** `encodeValues`, undefined when a value is unset: such a key equals none, as in SQL. */
export function encodeKey(row: ObjectLiteral, properties: string[]): string | undefined {
    const isUnset = properties.some((property) => (readProperty(row, property) ?? null) === null);

    return isUnset ? undefined : encodeValues(row, properties);
}
