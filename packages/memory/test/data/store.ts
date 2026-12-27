/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import type { MemoryEntityRepositoryOptions, MemoryStoreOptions } from '../../src';
import { MemoryEntityRepository, MemoryStore } from '../../src';

export type Run = {
    id: string,
    name: string,
    parentId?: string | null,
    parent?: Run,
};

export type Job = {
    id: string,
    name: string,
    runId?: string | null,
    run?: Run,
};

/** Runs refer to a parent run, jobs to a run. The ids are any string. */
export function createRunStore(options: MemoryStoreOptions = {}) {
    const store = new MemoryStore(options);
    const runOptions: MemoryEntityRepositoryOptions<Run> = {
        store,
        entity: 'run',
        isId: () => true,
        uniqueProperties: [['name']],
        references: [{
            relation: 'parent', 
            properties: { parentId: 'id' }, 
            entity: 'run', 
        }],
    };
    const jobOptions: MemoryEntityRepositoryOptions<Job> = {
        store,
        entity: 'job',
        isId: () => true,
        uniqueProperties: [['name']],
        references: [{
            relation: 'run', 
            properties: { runId: 'id' }, 
            entity: 'run', 
        }],
    };

    return {
        store,
        runOptions,
        jobOptions,
        runs: new MemoryEntityRepository<Run>(runOptions),
        jobs: new MemoryEntityRepository<Job>(jobOptions),
    };
}

/** Whether the promise is still open after every callback that could settle it ran. */
export async function isPending(promise: Promise<unknown>): Promise<boolean> {
    let isSettled = false;
    const settle = () => {
        isSettled = true;
    };

    promise.then(settle, settle);

    // an immediate runs after the queue of microtasks is empty: the store itself waits for nothing else
    await new Promise((resolve) => {
        setImmediate(resolve);
    });

    return !isSettled;
}
