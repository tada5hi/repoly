/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import type { DataSource } from 'typeorm';
import {
    afterEach,
    beforeEach,
    describe,
    expect,
    it,
} from 'vitest';
import { BadgeEntity } from '../data/badge';
import { BadgeRepository } from '../data/badge-repository';
import { createTestDataSource } from '../data-source';

describe('an embedded primary column and a computed property', () => {
    let dataSource: DataSource;
    let badges: BadgeRepository;

    beforeEach(async () => {
        dataSource = await createTestDataSource([BadgeEntity]);
        badges = new BadgeRepository(dataSource.getRepository(BadgeEntity));

        await dataSource.getRepository(BadgeEntity).insert([
            { key: { code: 'a' }, name: 'foo' },
            { key: { code: 'b' }, name: 'bar' },
        ]);
    });

    afterEach(async () => {
        await dataSource.destroy();
    });

    const readNames = async () => (await dataSource.getRepository(BadgeEntity).find({ order: { name: 'ASC' } }))
        .map((badge) => [badge.key.code, badge.name]);

    it('should update the row of the id alone', async () => {
        expect(await badges.updateById('a', { name: 'baz' })).toBe(true);
        expect(await badges.updateById('c', { name: 'baz' })).toBe(false);
        expect(await badges.updateById('a', {})).toBe(true);
        expect(await badges.updateById('c', {})).toBe(false);

        expect(await readNames()).toEqual([['b', 'bar'], ['a', 'baz']]);
    });

    it('should remove the row of the id alone', async () => {
        expect(await badges.removeById('c')).toBe(false);
        expect(await badges.removeById('a')).toBe(true);

        expect(await readNames()).toEqual([['b', 'bar']]);
    });

    it('should refuse a computed property in an order and in a patch', async () => {
        await expect(badges.findManyBy({}, { order: { count: 'ASC' } })).rejects.toBeInstanceOf(TypeError);
        await expect(badges.updateById('a', { count: 2 })).rejects.toBeInstanceOf(TypeError);

        expect(await readNames()).toEqual([['b', 'bar'], ['a', 'foo']]);
    });
});
