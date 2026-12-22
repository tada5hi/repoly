/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import type { AttributeStore } from '../store/types';

/**
 * The store serving the keys of a schema. A store of `properties: 'all'`
 * has no list of its properties: `keys` names the ones a query may read.
 */
export type AttributeKeyResolverInput = AttributeStore | {
    store: AttributeStore,
    keys?: readonly string[],
};
