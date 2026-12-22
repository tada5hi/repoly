/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import { ViewColumn, ViewEntity } from 'typeorm';

/** An entity without a primary column, which only a view can be. */
@ViewEntity({ name: 'overview', expression: 'SELECT \'a\' AS name' })
export class OverviewEntity {
    @ViewColumn()
    name!: string;
}
