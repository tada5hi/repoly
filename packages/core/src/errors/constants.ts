/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

export const ENTITY_ERROR_INSTANCE = Symbol.for('repoly/EntityError');

export enum EntityErrorCode {
    CONFLICT = 'ENTITY_CONFLICT',
    DEADLOCK = 'ENTITY_DEADLOCK',
    NOT_FOUND = 'ENTITY_NOT_FOUND',
    RELATION = 'ENTITY_RELATION',
    VALIDATION = 'ENTITY_VALIDATION',
}
