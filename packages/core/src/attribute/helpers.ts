/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import { isFreeFormKeyValid } from '@rapiq/core';
import { encodeAttributeValue } from './codec';
import { ATTRIBUTE_NAME_LENGTH_MAX, ATTRIBUTE_VALUE_LENGTH_MAX } from './constants';

/**
 * Whether a key can be one of a custom attribute: dot-separated segments of
 * letters, digits and `_`, with `-` and `:` inside a segment (`app.theme`,
 * `oidc:sub`), none of them reserved. The grammar is the one of rapiq: any
 * other key could be stored, but no `filter[attributes.<key>]` reaches it.
 */
export function isAttributeKeyValid(key: string): boolean {
    return key.length <= ATTRIBUTE_NAME_LENGTH_MAX && isFreeFormKeyValid(key);
}

/**
 * Whether a value can be one of a custom attribute: any but null, which
 * deletes the key, whose encoded text is at most `lengthMax` long.
 */
export function isAttributeValueValid(
    value: unknown,
    lengthMax: number = ATTRIBUTE_VALUE_LENGTH_MAX,
): boolean {
    if (value === null || typeof value === 'undefined') {
        return false;
    }

    // JSON has no text for a function or a symbol
    const { value: text } = encodeAttributeValue(value) as { value: string | undefined };

    return typeof text === 'string' && text.length <= lengthMax;
}
