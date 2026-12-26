/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import type { ErrorOptions } from '@ebec/core';

/**
 * Options of an error with a fixed code. The code is no option: the guards
 * recognise the error by it.
 */
export type EntityErrorOptions = Omit<ErrorOptions, 'code'> & {
    /** The word for the entity in the default message. default: 'entity' */
    entity?: string,
};

export type EntityValidationErrorOptions = EntityErrorOptions & {
    /** The property whose value is refused, where it is known. */
    property?: string,
};

export type EntityRelationErrorOptions = EntityErrorOptions & {
    /** The relation that does not hold, where it is known. */
    relation?: string,
};
