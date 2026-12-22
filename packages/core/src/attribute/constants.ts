/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

/**
 * Who defines an attribute row: the application (a property of its entity)
 * or its operator (free-form data under the entity's `attributes`).
 */
export enum AttributeKind {
    INTERNAL = 'internal',
    CUSTOM = 'custom',
}

/**
 * How an attribute row's text `value` is read back.
 */
export enum AttributeValueType {
    STRING = 'string',
    NUMBER = 'number',
    BOOLEAN = 'boolean',
    JSON = 'json',
    /**
     * An untyped row, stored without a record of its type: the type is
     * inferred from the text. Never produced by `encodeAttributeValue`.
     */
    LEGACY = 'legacy',
}

/**
 * At most this many custom attributes per entity, unless configured otherwise.
 */
export const ATTRIBUTE_CUSTOM_KEYS_MAX_DEFAULT = 100;

/** The length of the name of an attribute. */
export const ATTRIBUTE_NAME_LENGTH_MAX = 255;

/** Names no attribute can have: set on an object, they reach its prototype. */
export const ATTRIBUTE_NAMES_RESERVED: readonly string[] = ['__proto__', 'constructor', 'prototype'];

/**
 * The encoded text of a custom attribute value is at most this long, unless
 * configured otherwise. A policy, not a bound of the database: a custom
 * attribute is a small fact about its entity.
 */
export const ATTRIBUTE_VALUE_LENGTH_MAX = 4096;
