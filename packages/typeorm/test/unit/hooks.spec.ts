/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import { Query } from '@rapiq/core';
import type { DataSource } from 'typeorm';
import {
    afterEach,
    beforeEach,
    describe,
    expect,
    it,
} from 'vitest';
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
