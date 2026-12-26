/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import { ChildEntity, Column } from 'typeorm';
import { VehicleEntity } from './vehicle';

@ChildEntity('bus')
export class BusEntity extends VehicleEntity {
    @Column({ type: 'int', nullable: true })
    seats!: number | null;
}
