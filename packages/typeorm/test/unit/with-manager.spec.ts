/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

/* eslint-disable max-classes-per-file */

import { randomUUID } from 'node:crypto';
import type { EntityRepositoryLockMode } from 'repoly';
import type { DataSource, EntityManager, Repository } from 'typeorm';
import { isRowLockSupported } from 'typeorm-extension';
import {
    afterEach,
    beforeEach,
    describe,
    expect,
    it,
} from 'vitest';
import type { TypeormEntityRepositoryOptions } from '../../src';
import { TypeormEntityRepository } from '../../src';
import { CodeEntity } from '../data/code';
import { CodeRepository } from '../data/code-repository';
import { RecordEntity } from '../data/record';
import { RecordRepository } from '../data/record-repository';
import { createTestDataSource, databaseType } from '../data-source';

class LockingRepository extends RecordRepository {
    bind(manager: EntityManager, lock: EntityRepositoryLockMode): this {
        return this.withManager(manager, lock);
    }
}

class WithDependency extends LockingRepository {
    constructor(repository: Repository<RecordEntity>, readonly dependency: unknown) {
        super(repository);
    }
}

class Inheriting extends WithDependency {}

class WithOptions extends TypeormEntityRepository<RecordEntity> {
    constructor(repository: Repository<RecordEntity>, options: Partial<TypeormEntityRepositoryOptions> = {}) {
        super(repository, {
            alias: 'record',
            target: RecordEntity,
            entity: 'record',
            ...options,
        });
    }

    bind(manager: EntityManager, lock: EntityRepositoryLockMode): this {
        return this.withManager(manager, lock);
    }

    getOptions(): TypeormEntityRepositoryOptions {
        return this.options;
    }
}

class WithContext extends TypeormEntityRepository<RecordEntity> {
    constructor(context: { repository: Repository<RecordEntity> }) {
        super(context.repository, {
            alias: 'record',
            target: RecordEntity,
            entity: 'record',
        });
    }

    bind(manager: EntityManager): this {
        return this.withManager(manager, 'none');
    }
}

/** Fails inside of the constructor when it is handed a typeorm repository. */
class WithSource extends TypeormEntityRepository<RecordEntity> {
    constructor(source: DataSource) {
        super(source.getRepository(RecordEntity), {
            alias: 'record',
            target: RecordEntity,
            entity: 'record',
        });
    }

    bind(manager: EntityManager): this {
        return this.withManager(manager, 'none');
    }
}

class WithOptionalDependency extends LockingRepository {
    constructor(repository: Repository<RecordEntity>, readonly dependency?: unknown) {
        super(repository);
    }
}

describe('repository/module: withManager', () => {
    let dataSource: DataSource;

    beforeEach(async () => {
        dataSource = await createTestDataSource([CodeEntity, RecordEntity]);
    });

    afterEach(async () => {
        await dataSource.destroy();
    });

    it('should build an instance of the same class on the manager', async () => {
        const repository = new LockingRepository(dataSource.getRepository(RecordEntity));
        const queryRunner = dataSource.createQueryRunner();

        try {
            const bound = repository.bind(queryRunner.manager, 'none');

            expect(bound).toBeInstanceOf(LockingRepository);
            expect(bound).not.toBe(repository);
            expect(bound.manager).toBe(queryRunner.manager);
            expect(repository.manager).toBe(dataSource.manager);
        } finally {
            await queryRunner.release();
        }
    });

    it('should keep every option of the instance', () => {
        const options: TypeormEntityRepositoryOptions = {
            alias: 'other',
            target: RecordEntity,
            entity: 'other',
            nameProperty: 'value',
            scopeProperties: ['scopeId'],
            requiredProperties: ['id'],
            query: {},
            isId: () => true,
        };
        const repository = new WithOptions(dataSource.getRepository(RecordEntity), options);

        expect(repository.bind(dataSource.manager, 'write').getOptions()).toEqual({ ...options, lock: 'write' });
        expect(repository.getOptions()).toEqual(options);
    });

    it.skipIf(isRowLockSupported(databaseType))('should take no lock on a driver without row locks', async () => {
        const { id } = await dataSource.getRepository(RecordEntity).save({ name: 'foo' });
        const repository = new LockingRepository(dataSource.getRepository(RecordEntity));

        await dataSource.transaction(async (manager) => {
            const bound = repository.bind(manager, 'write');

            await expect(bound.findOneBy({ id })).resolves.toMatchObject({ id });
            await expect(bound.findOneById(id)).resolves.toMatchObject({ id });
        });

        const configured = new WithOptions(dataSource.getRepository(RecordEntity), { lock: 'write' });

        await expect(configured.findOneBy({ id })).resolves.toMatchObject({ id });
    });

    it.skipIf(!isRowLockSupported(databaseType))('should lock the single-row reads of the instance', async () => {
        const repository = new LockingRepository(dataSource.getRepository(RecordEntity));
        const bound = repository.bind(dataSource.manager, 'write');

        // no transaction is open: typeorm refuses to lock
        await expect(bound.findOneBy({ name: 'foo' })).rejects.toThrow(/lock/i);
        await expect(bound.findOneById(randomUUID())).rejects.toThrow(/lock/i);
        await expect(bound.findManyBy({ name: 'foo' })).resolves.toEqual([]);
        await expect(repository.findOneBy({ name: 'foo' })).resolves.toBeNull();
    });

    describe('a transaction opened elsewhere', () => {
        let codes: CodeRepository;
        let records: RecordRepository;

        beforeEach(() => {
            codes = new CodeRepository(dataSource.getRepository(CodeEntity));
            records = new RecordRepository(dataSource.getRepository(RecordEntity));
        });

        it('should bind several repositories to it', async () => {
            await dataSource.transaction(async (manager) => {
                const boundCodes = codes.withManager(manager);
                const boundRecords = records.withManager(manager);

                expect(boundRecords.manager).toBe(manager);

                await boundCodes.insert(boundCodes.create({ name: 'foo' }));
                await boundRecords.insert(boundRecords.create({ name: 'foo' }));

                // each reads what the transaction wrote
                expect(await boundCodes.findManyBy({})).toHaveLength(1);
                expect(await boundRecords.findOneByName('foo')).not.toBeNull();
            });

            expect(await codes.findManyBy({})).toHaveLength(1);
            expect(await records.findManyBy({})).toHaveLength(1);
        });

        it('should undo the writes of every repository with it', async () => {
            const error = new Error('foo');

            await expect(dataSource.transaction(async (manager) => {
                const boundCodes = codes.withManager(manager);
                const boundRecords = records.withManager(manager);

                await boundCodes.insert(boundCodes.create({ name: 'foo' }));
                await boundRecords.insert(boundRecords.create({ name: 'foo' }));

                throw error;
            })).rejects.toBe(error);

            expect(await codes.findManyBy({})).toEqual([]);
            expect(await records.findManyBy({})).toEqual([]);
        });

        it('should take the lock of the options unless one is named', () => {
            const repository = new WithOptions(dataSource.getRepository(RecordEntity), { lock: 'write' });

            expect(new WithOptions(dataSource.getRepository(RecordEntity)).withManager(dataSource.manager).getOptions().lock)
                .toBe('none');
            expect(repository.withManager(dataSource.manager).getOptions().lock).toBe('write');
            expect(repository.withManager(dataSource.manager, 'write-non-key').getOptions().lock).toBe('write-non-key');
        });
    });

    it('should refuse a class it can not build', () => {
        const repository = dataSource.getRepository(RecordEntity);

        expect(() => new WithDependency(repository, {}).bind(dataSource.manager, 'none')).toThrow(/withManager/);
        expect(() => new Inheriting(repository, {}).bind(dataSource.manager, 'none')).toThrow(/withManager/);
        expect(() => new WithContext({ repository }).bind(dataSource.manager)).toThrow(/withManager/);
        expect(() => new WithOptionalDependency(repository).bind(dataSource.manager, 'none')).toThrow(/withManager/);
        expect(() => new WithDependency(repository, {}).bind(dataSource.manager, 'none')).toThrow(TypeError);
    });

    it('should refuse a class whose constructor fails, with the error as cause', () => {
        expect(() => new WithSource(dataSource).bind(dataSource.manager)).toThrow(TypeError);
        expect(() => new WithSource(dataSource).bind(dataSource.manager)).toThrow(expect.objectContaining({
            message: expect.stringContaining('withManager'),
            cause: expect.any(TypeError),
        }));
    });
});
