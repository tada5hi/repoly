/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-8][0-9a-f]{3}-[089ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

/**
 * A UUID of any version, the nil UUID included.
 */
export function isUUID(value: unknown): value is string {
    return typeof value === 'string' && UUID_REGEX.test(value);
}
