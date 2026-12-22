/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import { In, IsNull } from 'typeorm';
import { describe, expect, it } from 'vitest';
import { resolveLockMode } from '../../src';
import { translateWhereConditions } from '../../src/repository/helpers';

describe('repository/helpers', () => {
    it('should translate null and arrays of a lookup by name', () => {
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

    it('should refuse an undefined value of a lookup by name', () => {
        expect(() => translateWhereConditions({ a: 1, b: undefined })).toThrow(TypeError);
        expect(() => translateWhereConditions({ a: 1, b: undefined })).toThrow('The condition on b is undefined.');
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
