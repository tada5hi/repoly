/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import type { ObjectLiteral } from 'repoly';
import { encodeValues, isScalar } from './helpers';

type TableIndex<K, T> = {
    properties: string[],
    isReference: boolean,
    /** The rows by the values of the properties. */
    rows: Map<string, Map<K, T>>,
    /** The rows a condition may find by another value than their own, see `isScalar`. */
    loose: Set<K>,
};

/**
 * Rows by a key, in the order they were added. A row is replaced, never
 * changed: the indexes would miss it.
 */
export class Table<K, T extends ObjectLiteral = ObjectLiteral> {
    private readonly rows = new Map<K, T>();

    /** One for each list of properties `find` was asked for. */
    private readonly indexes = new Map<string, TableIndex<K, T>>();

    entries(): Iterable<[K, T]> {
        return this.rows.entries();
    }

    toArray(): T[] {
        return this.rows.values().toArray();
    }

    get(key: K): T | undefined {
        return this.rows.get(key);
    }

    /** The rows whose properties hold the values `encodeValues` made a string of. */
    find(properties: string[], values: string, isReference: boolean = false): ReadonlyMap<K, T> {
        return this.getIndex(properties, isReference).rows.get(values) ?? new Map();
    }

    /** Whether `find` answers all a condition on the properties can match, among the rows of other keys than the excluded. */
    isExact(properties: string[], excluded?: { has(key: K): boolean }): boolean {
        for (const key of this.getIndex(properties).loose) {
            if (!excluded?.has(key)) {
                return false;
            }
        }

        return true;
    }

    /** Add a row at the end, or replace the one of the key in its place. */
    set(key: K, row: T): void {
        this.unindex(key);
        this.rows.set(key, row);
        this.indexes.forEach((index) => this.addTo(index, key, row));
    }

    delete(key: K): void {
        this.unindex(key);
        this.rows.delete(key);
    }

    clear(): void {
        this.rows.clear();
        this.indexes.clear();
    }

    private getIndex(properties: string[], isReference: boolean = false): TableIndex<K, T> {
        const name = JSON.stringify([isReference, ...properties]);
        let index = this.indexes.get(name);

        if (!index) {
            index = {
                properties, 
                isReference, 
                rows: new Map(), 
                loose: new Set(), 
            };
            this.indexes.set(name, index);

            for (const [key, row] of this.rows) {
                this.addTo(index, key, row);
            }
        }

        return index;
    }

    private addTo(index: TableIndex<K, T>, key: K, row: T): void {
        const values = encodeValues(row, index.properties, index.isReference);
        const rows = index.rows.get(values);

        if (rows) {
            rows.set(key, row);
        } else {
            index.rows.set(values, new Map([[key, row]]));
        }

        if (!isScalar(row, index.properties)) {
            index.loose.add(key);
        }
    }

    private unindex(key: K): void {
        const row = this.rows.get(key);

        if (!row) {
            return;
        }

        for (const {
            properties, 
            isReference, 
            rows, 
            loose, 
        } of this.indexes.values()) {
            const values = encodeValues(row, properties, isReference);
            const found = rows.get(values);

            found?.delete(key);
            loose.delete(key);

            if (found?.size === 0) {
                rows.delete(values);
            }
        }
    }
}
