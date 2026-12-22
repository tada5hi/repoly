/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import type { DataSource } from 'typeorm';
import { AccountAttributeEntity } from './data/account-attribute';

/** The stored attribute rows of an account, with the hash no read selects. */
export async function readAttributeRows(
    dataSource: DataSource,
    accountId: string,
    kind?: 'internal' | 'custom',
): Promise<AccountAttributeEntity[]> {
    const qb = dataSource.getRepository(AccountAttributeEntity)
        .createQueryBuilder('attribute')
        .addSelect('attribute.valueHash')
        .where('attribute.accountId = :accountId', { accountId })
        .orderBy('attribute.name');

    if (kind) {
        qb.andWhere('attribute.kind = :kind', { kind });
    }

    return qb.getMany();
}

/** The stored text of the attribute rows of an account, by name. */
export async function readAttributeValues(
    dataSource: DataSource,
    accountId: string,
    kind?: 'internal' | 'custom',
): Promise<Record<string, unknown>> {
    const rows = await readAttributeRows(dataSource, accountId, kind);

    return Object.fromEntries(rows.map((row) => [row.name, row.value]));
}
