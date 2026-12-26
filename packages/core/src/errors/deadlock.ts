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
 * The store gave up on the transaction to resolve a deadlock with another
 * one. Nothing of it is stored: run the whole transaction again.
 */
export class EntityDeadlockError extends EntityError {
    constructor(input: string | EntityErrorOptions = {}) {
        const { entity = 'entity', ...options } = typeof input === 'string' ? { message: input } : input;

        super({
            ...options,
            message: options.message ?? `The transaction on the ${entity} was given up to resolve a deadlock.`,
            code: EntityErrorCode.DEADLOCK,
        });
    }
}
