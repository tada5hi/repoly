/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import type { ObjectLiteral } from 'repoly';
import type { Lock, LockWaiter } from './types';

type LogEntry = {
    entity: string,
    key: string,
    /** What the transaction had written before, undefined when nothing. */
    previous: ObjectLiteral | null | undefined,
};

/** The writes and the locks of one transaction of a store. */
export class MemoryTransaction {
    /** By entity and row key, null for a removed row. */
    readonly writes = new Map<string, Map<string, ObjectLiteral | null>>();

    /** The locks it holds. */
    readonly locks = new Set<Lock>();

    /** The locks it waits for, several with parallel calls. */
    readonly waiters = new Set<LockWaiter>();

    /** The deadlock it was given up for. It keeps its locks until it ends. */
    aborted: Error | undefined;

    isEnded = false;

    /** The entity it was opened on. */
    readonly entity: string;

    private readonly log: LogEntry[] = [];

    constructor(entity: string) {
        this.entity = entity;
    }

    write(entity: string, key: string, row: ObjectLiteral | null): void {
        let writes = this.writes.get(entity);

        if (!writes) {
            writes = new Map();
            this.writes.set(entity, writes);
        }

        this.log.push({
            entity, 
            key, 
            previous: writes.get(key), 
        });
        writes.set(key, row);
    }

    /** The point `undo` goes back to. */
    mark(): number {
        return this.log.length;
    }

    undo(mark: number): void {
        for (const {
            entity, 
            key, 
            previous, 
        } of this.log.splice(mark).reverse()) {
            const writes = this.writes.get(entity)!;

            if (typeof previous === 'undefined') {
                writes.delete(key);
            } else {
                writes.set(key, previous);
            }
        }
    }
}
