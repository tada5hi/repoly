/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

/**
 * The key an entity's custom attributes are served under, unless its store
 * names another one (`fields=+attributes`, `filter[attributes.<key>]`, the
 * `attributes` map of a write).
 */
export const ATTRIBUTES_RELATION = 'attributes';

/** The length of the `name` column of an attribute row. */
export const ATTRIBUTE_NAME_LENGTH_MAX = 255;
