/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import type { ErrorOptions } from '@ebec/core';
import { BaseError, markInstanceof } from '@ebec/core';

export const ENTITY_ERROR_INSTANCE = Symbol.for('@repoly/core/EntityError');

export class EntityError extends BaseError {
    constructor(input?: string | ErrorOptions) {
        super(input);
        markInstanceof(this, ENTITY_ERROR_INSTANCE);
    }
}
