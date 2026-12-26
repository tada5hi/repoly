/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import type { ObjectLiteral } from 'repoly';
import { encodeKey } from './helpers';
import type { StoreState } from './state';
import type { MemoryTransaction } from './transaction';

/** The rows a transaction sees at one moment, indexed once per key: use it within one statement. */
export class StoreSnapshot {
    private readonly state: StoreState;

    private readonly transaction: MemoryTransaction | undefined;

    private readonly rows = new Map<string, ReadonlyMap<string, ObjectLiteral>>();

    private readonly indexes = new Map<string, Map<string, ObjectLiteral>>();

    constructor(state: StoreState, transaction?: MemoryTransaction) {
        this.state = state;
        this.transaction = transaction;
    }

    getRow(entity: string, key: string): ObjectLiteral | undefined {
        return this.getRows(entity).get(key);
    }

    /** A row whose properties hold the values `encodeKey` made a key of. */
    findRow(entity: string, properties: string[], key: string): ObjectLiteral | undefined {
        const name = JSON.stringify([entity, properties]);
        let index = this.indexes.get(name);

        if (!index) {
            index = new Map();

            for (const row of this.getRows(entity).values()) {
                const value = encodeKey(row, properties);

                if (value) {
                    index.set(value, row);
                }
            }

            this.indexes.set(name, index);
        }

        return index.get(key);
    }

    private getRows(entity: string): ReadonlyMap<string, ObjectLiteral> {
        let rows = this.rows.get(entity);

        if (!rows) {
            rows = this.state.getRows(entity, this.transaction);
            this.rows.set(entity, rows);
        }

        return rows;
    }
}
