/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import { DataSource } from 'typeorm';
import type { DataSourceOptions } from 'typeorm';

export const databaseType = (process.env.DB_TYPE || 'better-sqlite3') as DataSourceOptions['type'];

/**
 * The database the specs run on: `DB_TYPE` (`better-sqlite3` in memory by
 * default, `postgres` or `mysql`) and, for a server, `DB_HOST`, `DB_PORT`,
 * `DB_USERNAME`, `DB_PASSWORD` and `DB_DATABASE`.
 */
function buildOptions(): DataSourceOptions {
    const { env } = process;

    switch (databaseType) {
        case 'better-sqlite3':
            return { type: databaseType, database: ':memory:' };
        case 'postgres':
        case 'mysql':
            return {
                type: databaseType,
                host: env.DB_HOST,
                port: env.DB_PORT ? Number(env.DB_PORT) : undefined,
                username: env.DB_USERNAME,
                password: env.DB_PASSWORD,
                database: env.DB_DATABASE,
                // the first login on a fresh mysql server asks it for its RSA key
                ...(databaseType === 'mysql' ? { extra: { allowPublicKeyRetrieval: true } } : {}),
            };
        default:
            throw new Error(`The specs do not run on the database type ${databaseType}.`);
    }
}

/**
 * An initialized data source with an empty schema of the entities. `options`
 * are merged over the ones of the database (a logger, a flag of the driver).
 */
export async function createTestDataSource(
    entities: (new () => object)[],
    options: object = {},
): Promise<DataSource> {
    const dataSource = new DataSource({
        ...buildOptions(),
        ...options,
        entities,
        synchronize: true,
        dropSchema: true,
    } as DataSourceOptions);

    return dataSource.initialize();
}

/** Options that collect the statements a data source runs into `statements`. */
export function recordStatements(statements: string[]): Pick<DataSourceOptions, 'logging' | 'logger'> {
    const ignore = () => undefined;

    return {
        logging: ['query'],
        logger: {
            logQuery: (query) => {
                statements.push(query);
            },
            logQueryError: ignore,
            logQuerySlow: ignore,
            logSchemaBuild: ignore,
            logMigration: ignore,
            log: ignore,
        },
    };
}
