/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import type { ObjectLiteral } from 'repoly';
import type { IMemoryRows } from '../rows';
import { StoreRows } from './rows';
import { StoreState } from './state';
import type { MemoryEntityDefinition, MemoryStoreOptions } from './types';

/**
 * The rows of several repositories, which refer to each other, lock and
 * commit together as the tables of one database do. Pass it as `store` to
 * each of them.
 */
export class MemoryStore {
    private readonly state: StoreState;

    constructor(options: MemoryStoreOptions = {}) {
        this.state = new StoreState(options);
    }

    /**
     * Remove every row of every repository, whatever refers to it, e.g.
     * between two tests.
     *
     * @throws Error while a transaction is open.
     */
    clear(): void {
        this.state.clear();
    }

    /**
     * The rows of an entity, for the repository that is created on the store.
     *
     * @throws TypeError when the store knows the entity with other keys or
     * references, or a reference names no key of the entity it refers to.
     * @internal
     */
    connect<T extends ObjectLiteral>(definition: MemoryEntityDefinition): IMemoryRows<T> {
        this.state.define(definition);

        return new StoreRows<T>(this.state, definition);
    }
}
