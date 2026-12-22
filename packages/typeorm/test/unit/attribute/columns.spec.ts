/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { encodeAttributeColumns, encodeAttributeFilterOperand, hashAttributeValue } from '../../../src';

const sha256 = (text: string) => createHash('sha256').update(text).digest('hex');

describe('attribute/columns', () => {
    it('should hash the lowercase form of a text', () => {
        expect(hashAttributeValue('Düsseldorf')).toEqual(sha256('düsseldorf'));
        expect(hashAttributeValue('DÜSSELDORF')).toEqual(hashAttributeValue('düsseldorf'));
        expect(hashAttributeValue('')).toEqual(sha256(''));
    });

    it('should hash no missing text', () => {
        expect(hashAttributeValue(null)).toBeNull();
    });

    it.each([
        ['a string', 'Foo', { valueType: 'string', value: 'Foo' }],
        ['a number', 7, { valueType: 'number', value: '7' }],
        ['a boolean', false, { valueType: 'boolean', value: 'false' }],
        ['an object', { a: [1] }, { valueType: 'json', value: '{"a":[1]}' }],
        ['null', null, { valueType: 'json', value: 'null' }],
    ])('should encode %s with the hash of its text', (_label, input, stored) => {
        expect(encodeAttributeColumns(input)).toEqual({ ...stored, valueHash: hashAttributeValue(stored.value) });
    });

    it('should store no hash for a value that is not hashed', () => {
        expect(encodeAttributeColumns('s3cret', { hashed: false })).toEqual({
            valueType: 'string',
            value: 's3cret',
            valueHash: null,
        });
    });

    describe('filter operand', () => {
        it('should compare a string with string rows by its hash, without a case fold', () => {
            const operand = encodeAttributeFilterOperand('Sales');

            expect(operand?.value).toEqual(hashAttributeValue('sales'));
            expect(operand?.fold).toBe(false);
            expect(operand?.condition).toMatchObject({ field: 'valueType', value: 'string' });
        });

        it.each([
            [3, '3', ['number', 'string']],
            [true, 'true', ['boolean', 'string']],
            [false, 'false', ['boolean', 'string']],
        ])('should compare %s with the rows of its type and the string rows of its text', (input, text, types) => {
            const operand = encodeAttributeFilterOperand(input);

            expect(operand?.value).toEqual(hashAttributeValue(text));
            expect(operand?.fold).toBe(false);
            expect(operand?.condition).toMatchObject({ field: 'valueType', value: types });
        });

        it.each([
            [null],
            [undefined],
            [NaN],
            [[7]],
            [{ a: 1 }],
        ])('should refuse %s', (input) => {
            expect(encodeAttributeFilterOperand(input)).toBeUndefined();
        });
    });
});
