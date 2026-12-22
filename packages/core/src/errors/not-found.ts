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
 * An entity that has to exist is not stored.
 */
export class EntityNotFoundError extends EntityError {
    constructor(input: string | EntityErrorOptions = {}) {
        const { entity = 'entity', ...options } = typeof input === 'string' ? { message: input } : input;

        super({
            ...options,
            message: options.message ?? `The ${entity} could not be found.`,
            code: EntityErrorCode.NOT_FOUND,
        });
    }
}
