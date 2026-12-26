/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import {
    Column,
    Entity,
    VirtualColumn,
} from 'typeorm';
import { BadgeKey } from './badge-key';

/** An entity whose single primary column is the one of an embedded object, with a property that is computed. */
@Entity({ name: 'badge' })
export class BadgeEntity {
    @Column(() => BadgeKey)
    key!: BadgeKey;

    @Column({ type: 'varchar', length: 128 })
    name!: string;

    /** Named like the property inside of the key. */
    @Column({
        type: 'varchar', 
        length: 64, 
        nullable: true, 
    })
    code!: string | null;

    @VirtualColumn({ type: 'int', query: () => 'SELECT 1' })
    count!: number;
}
