/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import { createHash } from 'node:crypto';
import { encodeAttributeValue } from '@repoly/core';
import type { AttributeColumns } from './types';

/**
 * The `valueHash` of the canonical text of an attribute row: SHA-256 hex of
 * its lowercase form, so that a filter matches case-insensitively. Computed
 * in node only, for a write and for a filter operand alike: the `lower` of a
 * database disagrees with the one of JavaScript on some non-ASCII text, and
 * a row hashed one way is not found by an operand hashed the other.
 */
export function hashAttributeValue(text: string | null): string | null {
    if (text === null) {
        return null;
    }

    return createHash('sha256')
        .update(text.toLowerCase())
        .digest('hex');
}

/**
 * The value columns of an attribute row: its canonical text, its type and
 * the hash a filter compares. `hashed: false` (a secret) stores no hash: an
 * unsalted hash of a weak plaintext allows offline guessing.
 */
export function encodeAttributeColumns(
    input: unknown,
    options: { hashed?: boolean } = {},
): AttributeColumns {
    const stored = encodeAttributeValue(input);

    return {
        ...stored,
        valueHash: options.hashed === false ?
            null :
            hashAttributeValue(stored.value),
    };
}
