/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import type { EntityError, ObjectLiteral } from 'repoly';
import {
    EntityConflictError,
    EntityDeadlockError,
    EntityRelationError,
    EntityValidationError,
} from 'repoly';
import type { EntityMetadata, Repository } from 'typeorm';
import { QueryFailedError } from 'typeorm';
import {
    isDatabaseForeignKeyViolationError,
    isDatabaseUniqueViolationError,
    readDatabaseErrorCode,
} from 'typeorm-extension';

/** `23001`: the refusal of a RESTRICT rule since postgres 18, which typeorm-extension does not know. */
const RESTRICT_CODE = '23001';

/** The last one is the number of mssql. */
const DEADLOCK_CODES = ['40P01', 'ER_LOCK_DEADLOCK', '1205'];

/** A value a column refuses, besides the class 22 of postgres. */
const VALIDATION_CODES = [
    '23502',
    '23514',
    'SQLITE_CONSTRAINT_NOTNULL',
    'SQLITE_CONSTRAINT_CHECK',
    'SQLITE_CONSTRAINT_DATATYPE',
    'SQLITE_MISMATCH',
    'SQLITE_TOOBIG',
    'ER_BAD_NULL_ERROR',
    'ER_NO_DEFAULT_FOR_FIELD',
    'ER_DATA_TOO_LONG',
    'ER_WARN_DATA_OUT_OF_RANGE',
    'ER_TRUNCATED_WRONG_VALUE',
    'ER_TRUNCATED_WRONG_VALUE_FOR_FIELD',
    'ER_CHECK_CONSTRAINT_VIOLATED',
    'ER_INVALID_JSON_TEXT',
    'WARN_DATA_TRUNCATED',
];

/** Where the message of mysql names the column. A value it quotes comes before that. */
const MYSQL_COLUMN_PATTERNS = [
    /^Column '([^']+)' cannot be null$/,
    /^Field '([^']+)' doesn't have a default value$/,
    / for column '([^']+)' at row \d+$/,
];

type DriverError = {
    message?: string,
    /** Postgres names them apart. */
    table?: string,
    column?: string,
    constraint?: string,
};

function readDriverError(error: unknown): DriverError {
    return (error instanceof QueryFailedError ? error.driverError : error) as DriverError;
}

/** The table an INSERT or UPDATE of mysql writes, whose message names none. */
function readStatementTable(error: unknown): string | undefined {
    const statement = error instanceof QueryFailedError ? error.query : '';

    return /^(?:INSERT INTO|UPDATE) (?:`[^`]+`\.)*`([^`]+)`/.exec(statement)?.[1];
}

/**
 * The property of the column a refused value is for, undefined when the
 * driver does not name one the entity has: nothing else of its message is
 * handed on, which may quote the value.
 */
function findProperty(metadata: EntityMetadata, cause: unknown): string | undefined {
    const error = readDriverError(cause);
    const { message = '' } = error;
    const [, sqliteTable, sqliteColumn] = /^NOT NULL constraint failed: (.+)\.([^.]+)$/.exec(message) ?? [];
    const table = error.table ?? sqliteTable ?? readStatementTable(cause);
    const name = error.column ??
        sqliteColumn ??
        MYSQL_COLUMN_PATTERNS.map((pattern) => pattern.exec(message)?.[1]).find((match) => !!match);

    // the write may have reached another table: attribute rows, a cascade, a hook
    if (table && table !== metadata.tableName) {
        return undefined;
    }

    return metadata.columns.find((column) => column.databaseName === name)?.propertyPath;
}

/**
 * The property of the relation whose foreign key was violated, by the name of
 * the constraint in the entity metadata. On a removal it is one of the entity that
 * refers. Undefined where the driver names none (sqlite), or one the metadata
 * does not have, or has for several relations: a name is unique per table only.
 */
function findRelation(metadatas: EntityMetadata[], error: DriverError): string | undefined {
    const name = error.constraint ?? /CONSTRAINT `([^`]+)` FOREIGN KEY/.exec(error.message ?? '')?.[1];

    if (!name) {
        return undefined;
    }

    const paths = new Set(metadatas
        .flatMap((metadata) => metadata.relations)
        .filter((relation) => relation.foreignKeys.some((foreignKey) => foreignKey.name === name))
        .map((relation) => relation.propertyPath));

    return paths.size === 1 ? [...paths][0] : undefined;
}

export function isDeadlockError(error: unknown): boolean {
    return DEADLOCK_CODES.includes(readDatabaseErrorCode(error) ?? '');
}

/** The error of the contract for one of the driver, undefined for any other. */
export function translateDatabaseError<T extends ObjectLiteral>(
    repository: Repository<T>,
    entity: string,
    cause: unknown,
): EntityError | undefined {
    if (isDatabaseUniqueViolationError(cause)) {
        return new EntityConflictError({ entity, cause });
    }

    const { metadata, manager } = repository;
    const code = readDatabaseErrorCode(cause) ?? '';

    if (isDatabaseForeignKeyViolationError(cause) || code === RESTRICT_CODE) {
        return new EntityRelationError({
            entity,
            relation: findRelation(manager.dataSource.entityMetadatas, readDriverError(cause)),
            cause,
        });
    }

    if (isDeadlockError(cause)) {
        return new EntityDeadlockError({ entity, cause });
    }

    // a data exception of postgres. No other driver has a SQLSTATE for a code
    if (VALIDATION_CODES.includes(code) || /^22[0-9A-Z]{3}$/.test(code)) {
        return new EntityValidationError({
            entity,
            property: findProperty(metadata, cause),
            cause,
        });
    }

    return undefined;
}
