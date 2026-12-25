/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import { EntityErrorCode } from './constants';
import type { EntityErrorOptions } from './types';
import { EntityValidationError } from './validation';

/**
 * A write breaks a relation: an entity it refers to does not exist, or the
 * entity it removes is still referred to. A validation error with a code of
 * its own, which `isEntityRelationError` tells from the others.
 */
export class EntityRelationError extends EntityValidationError {
    protected static override readonly code: EntityErrorCode = EntityErrorCode.RELATION;

    constructor(input: string | EntityErrorOptions = {}) {
        const { entity = 'entity', ...options } = typeof input === 'string' ? { message: input } : input;

        super({
            ...options,
            message: options.message ?? `A relation of the ${entity} does not hold.`,
        });
    }
}
