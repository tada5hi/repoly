/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import { PrimaryColumn } from 'typeorm';

export class BadgeKey {
    @PrimaryColumn({ type: 'varchar', length: 64 })
    code!: string;
}
