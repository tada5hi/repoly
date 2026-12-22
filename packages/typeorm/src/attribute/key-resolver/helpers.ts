/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import type { KeyValueOperand } from '@rapiq/adapter-kit';
import { eq, inArray } from '@rapiq/core';
import { AttributeValueType } from '@repoly/core';
import { hashAttributeValue } from '../columns/helpers';

/**
 * A filter compares the text of the operand through its hash: the value
 * column has no length an index could hold, the index over `kind`, `name`
 * and `valueHash` serves the hash.
 */
function hash(text: string): string {
    return hashAttributeValue(text) as string;
}

/**
 * A filter operand of a property or a custom attribute, as the hash
 * `valueHash` holds, compared without a case fold: the hash is
 * case-insensitive by construction, and the `lower()` a folded comparison
 * renders on postgres would keep the index from serving it.
 *
 * A string matches string rows. A number or a boolean, which a parser may
 * have coerced from text, matches rows of its type and string rows of the
 * same text: a request can not tell `123` from `"123"`. A JSON value is
 * never matched, and neither is a row without a hash (an untyped or an
 * unhashed one).
 */
export function encodeAttributeFilterOperand(operand: unknown): KeyValueOperand | undefined {
    if (typeof operand === 'string') {
        return {
            value: hash(operand),
            condition: eq('valueType', AttributeValueType.STRING),
            fold: false,
        };
    }

    if (typeof operand === 'number' && Number.isFinite(operand)) {
        return {
            value: hash(`${operand}`),
            condition: inArray('valueType', [AttributeValueType.NUMBER, AttributeValueType.STRING]),
            fold: false,
        };
    }

    if (typeof operand === 'boolean') {
        return {
            value: hash(operand ? 'true' : 'false'),
            condition: inArray('valueType', [AttributeValueType.BOOLEAN, AttributeValueType.STRING]),
            fold: false,
        };
    }

    return undefined;
}
