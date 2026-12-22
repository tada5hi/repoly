/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import type { TypeormEntityRepositoryOptions } from '../../repository/types';
import type { AttributeStore } from '../store/types';

export type TypeormAttributeRepositoryOptions = Omit<TypeormEntityRepositoryOptions, 'attributes'> & {
    /**
     * The attribute store the rows belong to, the one the repository of the
     * parent has as `attributes`: both writers of a row then agree on its
     * foreign key, its bound, its scope properties and the names without a hash.
     */
    store: AttributeStore,
};
