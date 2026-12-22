/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import type { ErrorOptions } from '@ebec/core';
import { BaseError, markInstanceof } from '@ebec/core';
import { ENTITY_ERROR_INSTANCE } from './constants';

/**
 * `cause` is for logs: the message of a driver error can hold stored values,
 * so it is neither enumerable nor part of the serialised error.
 */
export class EntityError extends BaseError {
    constructor(input?: string | ErrorOptions) {
        super(input);
        markInstanceof(this, ENTITY_ERROR_INSTANCE);
        Object.defineProperty(this, 'cause', { enumerable: false });
    }

    override toJSON(): ReturnType<BaseError['toJSON']> {
        const output = super.toJSON();

        delete output.cause;

        return output;
    }
}
