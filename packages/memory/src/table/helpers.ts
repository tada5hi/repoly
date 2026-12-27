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

    if (value instanceof RegExp) {
        return { regexp: String(value) };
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

/** The value a reference holds in a property, or at a path into a nested one (`source.runId`). */
export function readReference(row: ObjectLiteral, property: string): unknown {
    if (property in row || !property.includes('.')) {
        return row[property];
    }

    return property.split('.').reduce<any>((value, name) => value?.[name], row);
}

/** The value of a property by its exact name, as a key names it. */
function readKey(row: ObjectLiteral, property: string): unknown {
    return row[property];
}

/**
 * The values of some properties as one string, equal for equal values. An
 * unset one equals an unset one. `isReference` reads paths.
 */
export function encodeValues(row: ObjectLiteral, properties: string[], isReference: boolean = false): string {
    const read = isReference ? readReference : readKey;

    return JSON.stringify(properties.map((property) => encodeValue(read(row, property) ?? null)));
}

/**
 * Whether the values are all unset, text, a finite number or a boolean: a
 * condition finds such a value only by an equal one, where it also finds a
 * list by an element, or a date and a bigint by their text.
 */
export function isScalar(row: ObjectLiteral, properties: string[]): boolean {
    return properties.every((property) => {
        const value = readKey(row, property) ?? null;

        return value === null || ['string', 'boolean'].includes(typeof value) || Number.isFinite(value);
    });
}

/** `encodeValues`, undefined when a value is unset: such a key equals none, as in SQL. */
export function encodeKey(row: ObjectLiteral, properties: string[], isReference: boolean = false): string | undefined {
    const read = isReference ? readReference : readKey;
    const isUnset = properties.some((property) => (read(row, property) ?? null) === null);

    return isUnset ? undefined : encodeValues(row, properties, isReference);
}
