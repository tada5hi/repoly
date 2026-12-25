/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */
import type { DataSourceOptions } from 'typeorm';

/**
 * The databases typeorm treats as postgres (its helper is not exported). They
 * know `FOR NO KEY UPDATE`, and a failed statement aborts their transaction.
 */
export function isPostgresFamily(type: DataSourceOptions['type']): boolean {
    return type === 'postgres' || type === 'aurora-postgres' || type === 'cockroachdb';
}

/** The databases whose driver may count the rows an update changed in place of the ones it matched. */
export function isMySQLFamily(type: DataSourceOptions['type']): boolean {
    return type === 'mysql' || type === 'mariadb' || type === 'aurora-mysql';
}
