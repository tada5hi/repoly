/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */


export class User {
    id!: string;

    name!: string;

    label() {
        return `user:${this.name}`;
    }
}
