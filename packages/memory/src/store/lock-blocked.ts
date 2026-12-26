/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import type { LockMode } from './constants';

/** Ends a statement that needs a lock another transaction holds. A caller gets it as a `cause` at most. */
export class LockBlocked extends Error {
    readonly lock: string;

    readonly mode: LockMode;

    constructor(lock: string, mode: LockMode) {
        super('The lock is held by another transaction.');

        this.lock = lock;
        this.mode = mode;
    }
}
