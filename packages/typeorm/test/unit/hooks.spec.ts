/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

/* eslint-disable max-classes-per-file */

import type { IQuery } from '@rapiq/core';
import {
    Field,
    Fields,
    Filters,
    Query,
    eq,
} from '@rapiq/core';
import type { DataSource } from 'typeorm';
import {
    afterEach,
    beforeEach,
    describe,
    expect,
    it,
} from 'vitest';
import { fetchMany } from '../../src';
import { RecordEntity } from '../data/record';
import { RecordRepository } from '../data/record-repository';
import { createTestDataSource } from '../data-source';

class TracingRepository extends RecordRepository {
    readonly calls: string[] = [];

    protected override carryKeys(entity: RecordEntity, data: Partial<RecordEntity>): RecordEntity {
        this.calls.push(`carryKeys:${data.name}`);

        return entity;
    }

    protected override async hydrateKeys(): Promise<void> {
        this.calls.push('hydrateKeys');
    }

    protected override async extendOne(): Promise<void> {
        this.calls.push('extendOne');
    }

    flush(): string[] {
        return this.calls.splice(0);
    }
}

/** Reads with builders of its own, through the parts of the base class. */
class CustomReadRepository extends RecordRepository {
    async findNames(query: IQuery): Promise<RecordEntity[]> {
        const qb = this.repository.createQueryBuilder('record').orderBy('record.name');
        const { complete } = this.applyQuery(qb, query);

        return fetchMany(qb, complete).then(({ data }) => data);
    }

    async findByIdOrValue(input: string, query?: IQuery): Promise<RecordEntity | null> {
        const qb = this.repository.createQueryBuilder('record')
            .where(this.isId(input) ? { id: input } : { value: input });

        return this.complete(await this.fetchOneWithQuery(qb, query));
    }
}

describe('repository/module: read parts', () => {
    it('should serve a read of a subclass', async () => {
        const dataSource = await createTestDataSource([RecordEntity]);

        try {
            const repository = new CustomReadRepository(dataSource.getRepository(RecordEntity));
            const { id } = await repository.insert(repository.create({ name: 'a', value: 'x' }));

            await repository.insert(repository.create({ name: 'b', value: 'y' }));

            expect((await repository.findNames(new Query({ fields: new Fields([new Field('name')]) }))).map(({ name }) => name))
                .toEqual(['a', 'b']);
            expect((await repository.findByIdOrValue(id))?.name).toBe('a');
            expect((await repository.findByIdOrValue('x'))?.id).toBe(id);
            expect(await repository.findByIdOrValue('x', new Query({ filters: new Filters('and', [eq('name', 'b')]) }))).toBeNull();
        } finally {
            await dataSource.destroy();
        }
    });
});

describe('repository/module: key hooks', () => {
    let dataSource: DataSource;
    let repository: TracingRepository;

    beforeEach(async () => {
        dataSource = await createTestDataSource([RecordEntity]);
        repository = new TracingRepository(dataSource.getRepository(RecordEntity));
    });

    afterEach(async () => {
        await dataSource.destroy();
    });

    it('should carry the keys of the data on create and merge', () => {
        repository.merge(repository.create({ name: 'a' }), { name: 'b' });

        expect(repository.flush()).toEqual(['carryKeys:a', 'carryKeys:b']);
    });

    it('should hydrate a row read by id or name before it is extended', async () => {
        const { id } = await repository.save(repository.create({ name: 'a' }));

        repository.flush();

        await repository.findOneById(id);
        expect(repository.flush()).toEqual(['hydrateKeys', 'extendOne']);

        await repository.findOneByName('a');
        expect(repository.flush()).toEqual(['hydrateKeys', 'extendOne']);
    });

    it('should not hydrate the row of a write or a query', async () => {
        const { id } = await repository.save(repository.create({ name: 'a' }));

        repository.flush();

        await repository.findOneBy({ id });
        await repository.findManyBy({ id });
        await repository.findMany(new Query());

        expect(repository.flush()).toEqual([]);
    });
});
