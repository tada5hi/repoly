/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import type { TypeormEntityRepositoryOptions } from '../../repository/types';

export type TypeormAttributeRepositoryOptions = TypeormEntityRepositoryOptions & {
    /**
     * The column of a row that names its parent. The row entity declares a
     * many-to-one relation to the parent over it.
     */
    foreignKey: string,
    /**
     * A parent holds at most this many custom rows.
     * default: `ATTRIBUTE_CUSTOM_KEYS_MAX_DEFAULT` of `@repoly/core`
     */
    customKeysMax?: number,
};
