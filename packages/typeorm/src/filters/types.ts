/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

export type ApplyFiltersOptions = {
    /** Refuse a condition on a relation, which a locking read can not join. default: false */
    singleTable?: boolean,
};
