/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import type { AttributeStoredValue } from '@repoly/core';

/** The value columns of an attribute row. */
export type AttributeColumns = AttributeStoredValue & {
    valueHash: string | null,
};
