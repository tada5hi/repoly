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
 * A write holds a value that can not be stored: one out of bounds or of the wrong shape.
 */
export class EntityValidationError extends EntityError {
    /** The code of the class. A subclass a guard tells apart sets its own. */
    protected static readonly code: EntityErrorCode = EntityErrorCode.VALIDATION;

    constructor(input: string | EntityErrorOptions = {}) {
        const { entity = 'entity', ...options } = typeof input === 'string' ? { message: input } : input;

        super({
            ...options,
            message: options.message ?? `The ${entity} is not valid.`,
            code: new.target.code,
        });
    }
}
