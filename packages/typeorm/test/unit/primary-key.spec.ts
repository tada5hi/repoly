/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import {
    Pagination,
    Query,
    Relation,
    Relations,
} from '@rapiq/core';
import type { DataSource } from 'typeorm';
import {
    afterEach,
    beforeEach,
    describe,
    expect,
    it,
} from 'vitest';
import { OrderEntity } from '../data/order';
import { OrderLabelEntity } from '../data/order-label';
import { OrderLineEntity } from '../data/order-line';
import { OrderLineRepository } from '../data/order-line-repository';
import { OrderNoteEntity } from '../data/order-note';
import { OrderNoteRepository } from '../data/order-note-repository';
import { OrderRepository } from '../data/order-repository';
import { OverviewEntity } from '../data/overview';
import { OverviewRepository } from '../data/overview-repository';
import { createTestDataSource } from '../data-source';

describe('repository/module (primary key)', () => {
    let dataSource: DataSource;
    let orders: OrderRepository;
    let lines: OrderLineRepository;

    beforeEach(async () => {
        dataSource = await createTestDataSource([OrderEntity, OrderLabelEntity, OrderLineEntity, OrderNoteEntity, OverviewEntity]);
        orders = new OrderRepository(dataSource.getRepository(OrderEntity));
        lines = new OrderLineRepository(dataSource.getRepository(OrderLineEntity));

        for (const number of ['1', '2', '3']) {
            await orders.insert(orders.create({ number, name: `order-${number}` }));

            for (const position of [1, 2]) {
                await lines.insert(lines.create({
                    orderNumber: number, 
                    position, 
                    name: `line-${number}-${position}`, 
                }));
                await dataSource.getRepository(OrderLabelEntity).insert({
                    text: `label-${number}-${position}`,
                    orderNumber: number,
                });
            }
        }
    });

    afterEach(async () => {
        if (dataSource.isInitialized) {
            await dataSource.destroy();
        }
    });

    it('should provide the primary properties of the metadata', () => {
        expect(lines.keyProperties).toEqual(['orderNumber', 'position']);
    });

    it('should return every child of to-many relations whatever their key', async () => {
        const relations = new Relations([new Relation('lines'), new Relation('labels')]);

        const all = await orders.findMany(new Query({ relations }));
        const page = await orders.findMany(new Query({ relations, pagination: new Pagination(2) }));

        expect(all.meta.total).toBe(3);
        expect(all.data).toHaveLength(3);
        expect(page.meta.total).toBe(3);
        expect(page.data).toHaveLength(2);

        for (const {
            number, 
            lines: children, 
            labels, 
        } of [...all.data, ...page.data]) {
            expect(children?.map((line) => line.position).sort()).toEqual([1, 2]);
            expect(labels?.map((label) => label.text).sort()).toEqual([`label-${number}-1`, `label-${number}-2`]);
        }
    });

    it('should join a relation to a root with a composite key', async () => {
        const { data, meta } = await lines.findMany(new Query({ relations: new Relations([new Relation('order')]) }));

        expect(meta.total).toBe(6);
        expect(data).toHaveLength(6);
        expect(data.every((line) => line.order?.number === line.orderNumber)).toBe(true);
    });

    it('should apply a query to a lookup by the primary column or the name', async () => {
        const query = new Query({ relations: new Relations([new Relation('lines')]) });

        for (const idOrName of ['2', 'order-2']) {
            const order = await orders.findOneByQuery(idOrName, query);

            expect(order?.number).toBe('2');
            expect(order?.lines).toHaveLength(2);
        }
    });

    it('should apply a query to a lookup by the name only with a composite key', async () => {
        expect(await lines.findOneByQuery('line-1-2')).toMatchObject({ orderNumber: '1', position: 2 });
        expect(await lines.findOneByQuery('1')).toBeNull();
        expect(await lines.findOneByIdOrName('line-1-2')).toMatchObject({ orderNumber: '1', position: 2 });
    });

    it('should take a key column from the relation the entity carries', async () => {
        const order = await orders.findOneBy({ number: '1' });
        const line = lines.create({
            order: order!, 
            position: 1, 
            name: 'changed', 
        });

        await lines.save(line);

        expect(await lines.findOneBy({ orderNumber: '1', position: 1 })).toMatchObject({ name: 'changed' });

        await lines.remove(line);

        expect(line).toMatchObject({ position: 1, order: { number: '1' } });
        expect(await lines.findManyBy({ orderNumber: '1' })).toHaveLength(1);
    });

    it('should serve an entity without a primary property', async () => {
        const overviews = new OverviewRepository(dataSource.getRepository(OverviewEntity));

        expect(await overviews.findOneByIdOrName('a')).toEqual({ name: 'a' });
        expect(await overviews.findMany(new Query())).toEqual({ data: [{ name: 'a' }], meta: { total: 1 } });

        // a query would fail on a closed connection
        await dataSource.destroy();

        await expect(overviews.findOneById('a')).rejects.toThrow(TypeError);
        await expect(overviews.findOneById('a'))
            .rejects.toThrow('A lookup by id requires a single primary property, the overview has 0.');
    });

    it('should keep the relation a key column shares its property with on a removal', async () => {
        const notes = new OrderNoteRepository(dataSource.getRepository(OrderNoteEntity));
        const order = await orders.findOneBy({ number: '1' });
        // `create` of typeorm fails on such a mapping
        const note = await notes.insert({ kind: 'a', order: order! });

        await notes.remove(note);

        expect(note).toEqual({ kind: 'a', order: { number: '1', name: 'order-1' } });
        expect(await notes.findManyBy({})).toEqual([]);
    });
});
