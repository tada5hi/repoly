/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import { EntityError } from './base';
import { EntityErrorCode } from './constants';
import type { EntityErrorOptions } from './types';

/**
 * A write collides with a stored entity: its primary key or a unique key is taken.
 */
export class EntityConflictError extends EntityError {
    constructor(input: string | EntityErrorOptions = {}) {
        const { entity = 'entity', ...options } = typeof input === 'string' ? { message: input } : input;

        super({
            ...options,
            message: options.message ?? `The ${entity} already exists.`,
            code: EntityErrorCode.CONFLICT,
        });
    }
}
