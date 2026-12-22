/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import { DataSource } from 'typeorm';
import type { DataSourceOptions } from 'typeorm';

/**
 * The database the specs run on: `DB_TYPE` (`better-sqlite3` in memory by
 * default, `postgres` or `mysql`) and, for a server, `DB_HOST`, `DB_PORT`,
 * `DB_USERNAME`, `DB_PASSWORD` and `DB_DATABASE`.
 */
function buildOptions(): DataSourceOptions {
    const { env } = process;
    const type = env.DB_TYPE || 'better-sqlite3';

    switch (type) {
        case 'better-sqlite3':
            return { type, database: ':memory:' };
        case 'postgres':
        case 'mysql':
            return {
                type,
                host: env.DB_HOST,
                port: env.DB_PORT ? Number(env.DB_PORT) : undefined,
                username: env.DB_USERNAME,
                password: env.DB_PASSWORD,
                database: env.DB_DATABASE,
            };
        default:
            throw new Error(`The specs do not run on the database type ${type}.`);
    }
}

/** An initialized data source with an empty schema of the entities. */
export async function createTestDataSource(entities: (new () => object)[]): Promise<DataSource> {
    const dataSource = new DataSource({
        ...buildOptions(),
        entities,
        synchronize: true,
        dropSchema: true,
    });

    return dataSource.initialize();
}
