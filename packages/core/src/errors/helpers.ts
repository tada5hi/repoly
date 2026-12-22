/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import { isObject, matchesInstanceof } from '@ebec/core';
import type { EntityError } from './base';
import { ENTITY_ERROR_INSTANCE } from './base';
import type { EntityConflictError } from './conflict';
import { EntityErrorCode } from './constants';
import type { EntityNotFoundError } from './not-found';

// by code and not by `instanceof`: an error of a second copy of this package,
// or one read back from JSON, has to match as well
function hasCode(input: unknown, code: EntityErrorCode) : boolean {
    return isObject(input) && input.code === code;
}

export function isEntityConflictError(input: unknown): input is EntityConflictError {
    return hasCode(input, EntityErrorCode.CONFLICT);
}

export function isEntityNotFoundError(input: unknown): input is EntityNotFoundError {
    return hasCode(input, EntityErrorCode.NOT_FOUND);
}

/**
 * Matches every subclass of `EntityError`, one with a code of its own included.
 */
export function isEntityError(input: unknown): input is EntityError {
    return matchesInstanceof(input, ENTITY_ERROR_INSTANCE) ||
        isEntityConflictError(input) ||
        isEntityNotFoundError(input);
}
