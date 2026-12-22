/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import { PGlite } from '@electric-sql/pglite';
import { drizzle as drizzlePostgres } from 'drizzle-orm/node-postgres';
import { drizzle as drizzlePglite } from 'drizzle-orm/pglite';
import { Pool } from 'pg';
import type { DrizzleDatabase } from '../src';
import { DDL, relations } from './data/schema';

/** PGlite has one connection: a lock can be observed on a server only. */
export const isServer = process.env.DB_TYPE === 'postgres';

export type TestDatabase = {
    db: DrizzleDatabase,
    teardown: () => Promise<void>,
};

let pglite: PGlite | undefined;

export async function createTestDatabase(): Promise<TestDatabase> {
    if (!isServer) {
        // starting one takes a second: a spec file shares it, each test drops the tables
        pglite ??= await PGlite.create();
        await pglite.exec(DDL);

        return { db: drizzlePglite({ client: pglite, relations }), teardown: async () => undefined };
    }

    const client = new Pool({
        host: process.env.DB_HOST,
        port: Number(process.env.DB_PORT ?? 5432),
        user: process.env.DB_USERNAME,
        password: process.env.DB_PASSWORD,
        database: process.env.DB_DATABASE,
    });

    await client.query(DDL);

    return { db: drizzlePostgres({ client, relations }), teardown: () => client.end() };
}
