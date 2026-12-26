/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

/* eslint-disable @tada5hi/no-reexport-shims -- public API: the helper the repositories open their transactions with */
export { runInTransaction } from 'typeorm-extension';
export type { TransactionOptions } from 'typeorm-extension';
