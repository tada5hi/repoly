/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import { isUUID } from '@repoly/core';
import { In, IsNull } from 'typeorm';
import { describe, expect, it } from 'vitest';
import {
    hasUnmatchableId,
    resolveLockMode,
    resolveWhereConditions,
    translateWhereConditions,
} from '../../src';

describe('repository/helpers', () => {
    it('should translate null and arrays of a condition', () => {
        expect(translateWhereConditions({
            a: null,
            b: ['x', 'y'],
            c: 1,
        })).toEqual({
            a: IsNull(),
            b: In(['x', 'y']),
            c: 1,
        });
    });

    it('should refuse an undefined value of a condition', () => {
        expect(() => translateWhereConditions({ a: 1, b: undefined })).toThrow(TypeError);
        expect(() => resolveWhereConditions({ id: 'foo', b: undefined }, isUUID)).toThrow('The condition on b is undefined.');
    });

    it('should resolve a condition that can match, without the ids no row can have', () => {
        const id = '019b0000-0000-7000-8000-00000000000a';

        expect(resolveWhereConditions({ id: 'foo' }, isUUID)).toBeUndefined();
        expect(resolveWhereConditions({ id: ['foo', id], a: null }, isUUID)).toEqual({ id: In([id]), a: IsNull() });
    });

    it('should recognise an id no row can have', () => {
        expect(hasUnmatchableId({ id: 'foo' }, isUUID)).toBe(true);
        expect(hasUnmatchableId({ id: '019b0000-0000-7000-8000-00000000000a' }, isUUID)).toBe(false);
        expect(hasUnmatchableId({ name: 'foo' }, isUUID)).toBe(false);
        expect(hasUnmatchableId({ id: '1' }, (value) => /^\d+$/.test(value))).toBe(false);
    });

    it('should resolve the lock mode of the database', () => {
        expect(resolveLockMode('none', 'postgres')).toBeUndefined();
        expect(resolveLockMode('update', 'postgres')).toBe('pessimistic_write');
        expect(resolveLockMode('update', 'mysql')).toBe('pessimistic_write');
        expect(resolveLockMode('no-key-update', 'postgres')).toBe('for_no_key_update');
        expect(resolveLockMode('no-key-update', 'aurora-postgres')).toBe('for_no_key_update');
        expect(resolveLockMode('no-key-update', 'cockroachdb')).toBe('for_no_key_update');
        expect(resolveLockMode('no-key-update', 'mysql')).toBe('pessimistic_write');
    });
});
