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

    it.each([
        ['with the entity loaded', {}],
        ['in one statement', { load: false }],
    ])('should update the row of the id alone %s', async (_name, options) => {
        expect(await badges.updateById('a', { name: 'baz' }, options)).toBe(true);
        expect(await badges.updateById('c', { name: 'baz' }, options)).toBe(false);
        expect(await badges.updateById('a', {}, options)).toBe(true);
        expect(await badges.updateById('c', {}, options)).toBe(false);

        expect(await readNames()).toEqual([['b', 'bar'], ['a', 'baz']]);
    });

    it.each([
        ['with the entity loaded', {}],
        ['in one statement', { load: false }],
    ])('should remove the row of the id alone %s', async (_name, options) => {
        expect(await badges.removeById('c', options)).toBe(false);
        expect(await badges.removeById('a', options)).toBe(true);

        expect(await readNames()).toEqual([['b', 'bar']]);
    });

    it('should clear a column named like a property of the key', async () => {
        await badges.updateById('a', { code: 'x' });

        const badge = await dataSource.getRepository(BadgeEntity).findOneByOrFail({ name: 'foo' });
        const merged = badges.merge(badge, { key: undefined, code: undefined }, { undefined: 'clear' });

        expect(merged).toMatchObject({ key: { code: 'a' }, code: null });
        await badges.save(merged);
        expect(await dataSource.getRepository(BadgeEntity).findOneByOrFail({ name: 'foo' })).toMatchObject({ key: { code: 'a' }, code: null });
    });

    it('should refuse a computed property in a patch', async () => {
        await expect(badges.updateById('a', { count: 2 })).rejects.toBeInstanceOf(TypeError);

        expect(await readNames()).toEqual([['b', 'bar'], ['a', 'foo']]);
    });
});
