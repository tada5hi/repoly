/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import type { AttributeKind, AttributeValue, AttributeValueType } from 'repoly';

/**
 * An attribute row as a repository serves it: its value is decoded. The
 * entity of an attribute store implements it: a column for each property,
 * `valueHash` nullable and with `select: false`.
 */
export type AttributeRow = {
    id: string,
    name: string,
    kind: `${AttributeKind}`,
    valueType: `${AttributeValueType}`,
    value: AttributeValue,
    valueHash?: string | null,
};

/**
 * An attribute row as it is stored: the canonical text of its value, its
 * type and the hash a filter compares.
 */
export type AttributeStoreRow = Omit<AttributeRow, 'value'> & {
    value: string | null,
};
