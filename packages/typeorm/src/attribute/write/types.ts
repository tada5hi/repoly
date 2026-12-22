/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

export type AttributeStoreWriteOptions = {
    /**
     * `true` deletes every internal row whose name the write does not carry;
     * a predicate deletes the internal rows it names. A row the write
     * carries with a value is never deleted. default: false
     */
    replace?: boolean | ((name: string) => boolean),
};
