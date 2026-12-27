/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import type { ObjectLiteral } from 'repoly';
import { isEqual } from 'smob';
import { Table } from '../table';
import { isSameKey } from './helpers';
import { LockTable } from './lock-table';
import { MemoryTransaction } from './transaction';
import type {
    EntityWrites,
    MemoryEntityDefinition,
    MemoryEntityReference,
    MemoryStoreOptions,
} from './types';

/** What the repositories of a store share: the committed rows, the definitions and the locks. */
export class StoreState {
    readonly locks = new LockTable();

    readonly options: MemoryStoreOptions;

    private readonly definitions = new Map<string, MemoryEntityDefinition>();

    /** By entity and row key. */
    private readonly tables = new Map<string, Table<string>>();

    private readonly transactions = new Set<MemoryTransaction>();

    constructor(options: MemoryStoreOptions = {}) {
        this.options = options;
    }

    /** @throws TypeError when the entity is defined in another way, or a reference names no key. */
    define(definition: MemoryEntityDefinition): void {
        const { entity } = definition;
        const known = this.definitions.get(entity);

        if (known) {
            if (!isEqual(known, definition)) {
                throw new TypeError(`The store knows the ${entity} with other keys or references.`);
            }

            return;
        }

        this.assertRelations(definition);

        const definitions = new Map(this.definitions).set(entity, definition);

        for (const { references } of definitions.values()) {
            references.forEach((reference) => this.assertReference(reference, definitions.get(reference.entity)));
        }

        this.definitions.set(entity, definition);
        this.tables.set(entity, new Table());
    }

    getDefinition(entity: string): MemoryEntityDefinition {
        const definition = this.definitions.get(entity);

        if (!definition) {
            throw new TypeError(`The store does not know the ${entity}: create its repository first.`);
        }

        return definition;
    }

    /** Every reference to the entity, with the entity that declares it. */
    getReferencesTo(entity: string): { owner: string, reference: MemoryEntityReference }[] {
        return this.definitions.values().toArray().flatMap((definition) => (
            definition.references
                .filter((reference) => reference.entity === entity)
                .map((reference) => ({ owner: definition.entity, reference }))
        ));
    }

    /** The rows of the entity: the committed ones, and over them what the transaction wrote. */
    getRows(entity: string, transaction?: MemoryTransaction): ObjectLiteral[] {
        const table = this.tables.get(entity)!;
        const writes = transaction?.writes.get(entity);

        if (!writes) {
            return table.toArray();
        }

        const rows = new Map(table.entries());

        this.applyWrites(rows, writes);

        return rows.values().toArray();
    }

    getRow(entity: string, key: string, transaction?: MemoryTransaction): ObjectLiteral | undefined {
        const write = transaction?.writes.get(entity)?.byKey.get(key);

        return write ? write.row ?? undefined : this.tables.get(entity)!.get(key);
    }

    /** The rows among `getRows` whose properties hold the values `encodeValues` made a string of. */
    findRows(
        entity: string,
        properties: string[],
        values: string,
        transaction?: MemoryTransaction,
        isReference: boolean = false,
    ): ObjectLiteral[] {
        const stored = this.tables.get(entity)!.find(properties, values, isReference);
        const writes = transaction?.writes.get(entity);

        if (!writes) {
            return stored.values().toArray();
        }

        return [
            ...[...stored].filter(([key]) => !writes.byKey.has(key)).map(([, row]) => row),
            ...writes.rows.find(properties, values, isReference).values(),
        ];
    }

    /** Whether `findRows` answers all a condition on the properties can match. */
    isExact(entity: string, properties: string[], transaction?: MemoryTransaction): boolean {
        const writes = transaction?.writes.get(entity);

        return this.tables.get(entity)!.isExact(properties, writes?.byKey) && (!writes || writes.rows.isExact(properties));
    }

    /** `entity` is the word in the error of a deadlock. */
    begin(entity: string): MemoryTransaction {
        const transaction = new MemoryTransaction(entity);

        this.transactions.add(transaction);

        return transaction;
    }

    commit(transaction: MemoryTransaction): void {
        for (const [entity, writes] of transaction.writes) {
            this.applyWrites(this.tables.get(entity)!, writes);
        }

        this.end(transaction);
    }

    /** Discard the writes and release the locks. */
    end(transaction: MemoryTransaction): void {
        transaction.isEnded = true;
        this.transactions.delete(transaction);
        this.locks.release(transaction, new TypeError('The transaction ended before the call got its lock.'));
    }

    clear(): void {
        if (this.transactions.size > 0) {
            throw new Error('The store can not be cleared while a transaction is open.');
        }

        this.tables.forEach((table) => table.clear());
    }

    private applyWrites(table: Table<string> | Map<string, ObjectLiteral>, { byKey }: EntityWrites): void {
        for (const [key, { row, isMoved }] of byKey) {
            if (isMoved) {
                table.delete(key);
            }

            if (row) {
                table.set(key, row);
            } else {
                table.delete(key);
            }
        }
    }

    private assertRelations({
        entity, 
        primaryProperties, 
        references, 
    }: MemoryEntityDefinition): void {
        const relations = references.map(({ relation }) => relation);
        const properties = references.flatMap((reference) => Object.keys(reference.properties));
        const isDistinct = new Set(relations).size === relations.length &&
            relations.every((relation) => !(
                properties.some((property) => property === relation || property.startsWith(`${relation}.`)) ||
                primaryProperties.includes(relation)
            ));

        // a write drops the property of a relation
        if (!isDistinct) {
            throw new TypeError(`Each relation of the ${entity} needs a name of its own, which is no property it stores.`);
        }
    }

    private assertReference(reference: MemoryEntityReference, target: MemoryEntityDefinition | undefined): void {
        // one that is not known yet is checked with its own definition
        if (!target) {
            return;
        }

        const properties = Object.values(reference.properties) as string[];
        const isKey = properties.length > 0 && [target.primaryProperties, ...target.uniqueProperties].some((key) => isSameKey(key, properties));

        if (!isKey) {
            throw new TypeError(`The relation ${reference.relation} refers to ${properties.join(', ') || 'nothing'}, which is no key of the ${target.entity}.`);
        }
    }
}
