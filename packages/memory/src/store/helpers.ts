/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

/** Whether two keys name the same properties, in any order. */
export function isSameKey(a: string[], b: string[]): boolean {
    return a.length === b.length && a.every((property) => b.includes(property));
}
