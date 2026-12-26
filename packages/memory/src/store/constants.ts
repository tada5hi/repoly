/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import type { EntityRepositoryLockMode } from 'repoly';

/** The row locks of postgres, from the weakest to the strongest: a stronger one covers the weaker ones. */
export enum LockMode {
    /** Of a row that is referred to: its key stays, the rest may change. */
    KEY_SHARE = 1,
    SHARE = 2,
    /** Of an update that changes no key. */
    NO_KEY_UPDATE = 3,
    UPDATE = 4,
}

/** The locks two transactions can not hold at once. */
export const LOCK_CONFLICTS: Record<LockMode, LockMode[]> = {
    [LockMode.KEY_SHARE]: [LockMode.UPDATE],
    [LockMode.SHARE]: [LockMode.NO_KEY_UPDATE, LockMode.UPDATE],
    [LockMode.NO_KEY_UPDATE]: [LockMode.SHARE, LockMode.NO_KEY_UPDATE, LockMode.UPDATE],
    [LockMode.UPDATE]: [LockMode.KEY_SHARE, LockMode.SHARE, LockMode.NO_KEY_UPDATE, LockMode.UPDATE],
};

/** The row lock of each lock mode of the contract. */
export const READ_LOCKS: Record<Exclude<EntityRepositoryLockMode, 'none'>, LockMode> = {
    read: LockMode.SHARE,
    'write-non-key': LockMode.NO_KEY_UPDATE,
    write: LockMode.UPDATE,
};
