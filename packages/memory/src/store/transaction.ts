/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import type { ObjectLiteral } from 'repoly';
import type { Lock, LockWaiter, RowWrite } from './types';

type LogEntry = {
    entity: string,
    key: string,
    row: ObjectLiteral | null,
};

/** The writes and the locks of one transaction of a store. */
export class MemoryTransaction {
    /** By entity and row key. */
    readonly writes = new Map<string, Map<string, RowWrite>>();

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
        this.log.push({
            entity, 
            key, 
            row, 
        });
        this.apply(entity, key, row);
    }

    /** The point `undo` goes back to. */
    mark(): number {
        return this.log.length;
    }

    undo(mark: number): void {
        if (this.log.splice(mark).length === 0) {
            return;
        }

        this.writes.clear();
        this.log.forEach(({
            entity, 
            key, 
            row, 
        }) => this.apply(entity, key, row));
    }

    private apply(entity: string, key: string, row: ObjectLiteral | null): void {
        let writes = this.writes.get(entity);

        if (!writes) {
            writes = new Map();
            this.writes.set(entity, writes);
        }

        const previous = writes.get(key);
        const isReinserted = !!row && previous?.row === null;

        if (isReinserted) {
            // behind the rows inserted since
            writes.delete(key);
        }

        writes.set(key, { row, isMoved: isReinserted || !!previous?.isMoved });
    }
}
