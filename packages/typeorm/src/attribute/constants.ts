/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

/**
 * The property an entity's custom attributes are served as, unless its store
 * names another one (`fields=+attributes`, `filter[attributes.<key>]`, the
 * `attributes` map of a write).
 */
export const ATTRIBUTE_CUSTOM_PROPERTY_DEFAULT = 'attributes';

/** The length of the `name` column of an attribute row. */
export const ATTRIBUTE_NAME_LENGTH_MAX = 255;

/** Names no attribute can have: set on an object, they reach its prototype. */
export const ATTRIBUTE_NAMES_RESERVED: readonly string[] = ['__proto__', 'constructor', 'prototype'];
