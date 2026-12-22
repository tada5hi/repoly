/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import { Column } from 'typeorm';

/** Embedded in the account: an object of the entity that is neither a column nor a relation. */
export class AccountContact {
    @Column({
        type: 'varchar',
        length: 128,
        nullable: true,
    })
    email!: string | null;
}
