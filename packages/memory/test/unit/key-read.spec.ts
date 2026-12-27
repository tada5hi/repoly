/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import type { ICondition } from '@rapiq/core';
import {
    and,
    eq,
    ne,
    or,
} from '@rapiq/core';
import {
    afterEach,
    describe,
    expect,
    it,
    vi,
} from 'vitest';
import { MemoryEntityRepository, MemoryStore } from '../../src';
import { Table } from '../../src/table';

type Item = {
    id: string,
    scope?: unknown,
    code?: unknown,
    state?: string,
};

const DATE = new Date('2026-12-27T10:00:00.000Z');

function createItems(store?: MemoryStore) {
    return new MemoryEntityRepository<Item>({
        store,
        entity: 'item',
        isId: () => true,
        uniqueProperties: [['scope', 'code']],
    });
}

describe.each([
    ['rows of its own', () => createItems()],
    ['a store', () => createItems(new MemoryStore())],
])('src/repository (reads by a key, %s)', (_name, create) => {
    afterEach(() => vi.restoreAllMocks());

    const seed = () => {
        const items = create();

        items.seed([
            {
                id: 'a', 
                scope: 's', 
                code: 1, 
                state: 'open', 
            },
            {
                id: 'b', 
                scope: 's', 
                code: 2, 
                state: 'open', 
            },
            { id: 'c', scope: 's' },
        ]);

        return items;
    };

    it('should find a row by a key without a scan', async () => {
        const items = seed();
        const scan = vi.spyOn(Table.prototype, 'toArray');

        await expect(items.findOneById('b')).resolves.toMatchObject({ code: 2 });
        await expect(items.findOneById('x')).resolves.toBeNull();
        await expect(items.findOneBy({ scope: 's', code: 1 })).resolves.toMatchObject({ id: 'a' });
        await expect(items.findManyBy(and(eq('id', 'a'), eq('state', 'open')))).resolves.toHaveLength(1);
        await expect(items.removeManyBy({ id: 'a' })).resolves.toBe(1);
        await expect(items.findOneById('a')).resolves.toBeNull();
        await expect(items.findOneById('b')).resolves.not.toBeNull();
        expect(scan).not.toHaveBeenCalled();

        await expect(items.findManyBy({ scope: 's' })).resolves.toHaveLength(2);
        expect(scan).toHaveBeenCalled();
    });

    it.each<[string, ICondition, string[]]>([
        ['another condition refuses the row', and(eq('id', 'a'), eq('state', 'closed')), []],
        ['the key is required twice', and(eq('id', 'a'), eq('id', 'b')), []],
        ['the key is one of two choices', or(eq('id', 'a'), eq('state', 'open')), ['a', 'b']],
        ['the key is negated', ne('id', 'a'), ['b', 'c']],
        ['a part of the key is required to be unset', and(eq('scope', 's'), eq('code', null)), ['c']],
        ['the value has another type', and(eq('scope', 's'), eq('code', '1')), []],
    ])('should answer the rows of the condition when %s', async (_label, condition, ids) => {
        const rows = await seed().findManyBy(condition);

        expect(rows.map((row) => row.id)).toEqual(ids);
    });

    it('should find a key by findMany without regard to case', async () => {
        await expect(seed().findMany({ filters: { id: 'A' } })).resolves.toMatchObject({ data: [{ id: 'a' }], meta: { total: 1 } });
    });

    it.each<[string, unknown, unknown]>([
        ['a list by an element', ['x', 'y'], 'y'],
        ['a date by its text', DATE, DATE.toISOString()],
        ['a bigint by its text', 12n, '12'],
    ])('should still find %s', async (_label, code, text) => {
        const items = seed();

        await items.insert({
            id: 'd', 
            scope: 's', 
            code, 
        });

        await expect(items.findOneBy({ scope: 's', code: text as string })).resolves.toMatchObject({ id: 'd' });

        await items.removeById('d');
        await expect(items.findOneBy({ scope: 's', code: text as string })).resolves.toBeNull();
        await expect(items.findOneBy({ scope: 's', code: 1 })).resolves.toMatchObject({ id: 'a' });
    });
});

describe('src/repository (reads by a key in a transaction)', () => {
    afterEach(() => vi.restoreAllMocks());

    it('should find a row by a key without a scan', async () => {
        const items = createItems(new MemoryStore());

        // found by its element: a condition on the key scans while it is stored
        items.seed([{
            id: 'a', 
            scope: 's', 
            code: 1, 
        }, {
            id: 'b', 
            scope: 's', 
            code: ['x'], 
        }]);

        await items.transaction(async (tx) => {
            await tx.save({
                id: 'b', 
                scope: 's', 
                code: 2, 
            });

            // a transaction scans the stored rows by `entries`, and its own by either
            const scans = [vi.spyOn(Table.prototype, 'entries'), vi.spyOn(Table.prototype, 'toArray')];

            await expect(tx.findOneById('b')).resolves.toMatchObject({ code: 2 });
            await expect(tx.findOneBy({ scope: 's', code: 1 })).resolves.toMatchObject({ id: 'a' });
            await expect(tx.findOneBy({ scope: 's', code: 'x' })).resolves.toBeNull();
            scans.forEach((scan) => expect(scan).not.toHaveBeenCalled());
        });
    });

    it('should see its own writes, and others the committed ones', async () => {
        const items = createItems(new MemoryStore());

        items.seed([{
            id: 'a', 
            scope: 's', 
            code: 1, 
        }, {
            id: 'b', 
            scope: 's', 
            code: 2, 
        }]);

        await items.transaction(async (tx) => {
            await tx.save({
                id: 'a', 
                scope: 's', 
                code: 9, 
            });
            await tx.removeById('b');
            await tx.insert({
                id: 'd', 
                scope: 's', 
                code: ['x'], 
            });

            await expect(tx.findOneBy({ scope: 's', code: 1 })).resolves.toBeNull();
            await expect(tx.findOneBy({ scope: 's', code: 9 })).resolves.toMatchObject({ id: 'a' });
            await expect(tx.findOneBy({ scope: 's', code: 'x' })).resolves.toMatchObject({ id: 'd' });
            await expect(tx.findOneById('b')).resolves.toBeNull();

            await expect(items.findOneBy({ scope: 's', code: 1 })).resolves.toMatchObject({ id: 'a' });
            await expect(items.findOneBy({ scope: 's', code: 9 })).resolves.toBeNull();
            await expect(items.findOneById('b')).resolves.toMatchObject({ code: 2 });
        });

        await expect(items.findOneBy({ scope: 's', code: 9 })).resolves.toMatchObject({ id: 'a' });
        await expect(items.findOneBy({ scope: 's', code: 1 })).resolves.toBeNull();
    });
});
