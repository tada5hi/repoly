/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import { describe, expect, it } from 'vitest';
import {
    ATTRIBUTE_NAME_LENGTH_MAX,
    ATTRIBUTE_VALUE_LENGTH_MAX,
    AttributeValueType,
    decodeAttributeRow,
    decodeAttributeValue,
    encodeAttributeValue,
    isAttributeKeyValid,
    isAttributeValueValid,
} from '../../src';

describe('src/attribute', () => {
    it.each([
        ['sales', AttributeValueType.STRING, 'sales'],
        ['true', AttributeValueType.STRING, 'true'],
        ['123', AttributeValueType.STRING, '123'],
        ['', AttributeValueType.STRING, ''],
        [123, AttributeValueType.NUMBER, '123'],
        [-1.5, AttributeValueType.NUMBER, '-1.5'],
        [true, AttributeValueType.BOOLEAN, 'true'],
        [false, AttributeValueType.BOOLEAN, 'false'],
        [null, AttributeValueType.JSON, 'null'],
        [['dev', 'ops'], AttributeValueType.JSON, '["dev","ops"]'],
        [{ a: { b: 1 } }, AttributeValueType.JSON, '{"a":{"b":1}}'],
    ])('should round-trip %j', (input, valueType, value) => {
        const stored = encodeAttributeValue(input);

        expect(stored).toEqual({ valueType, value });
        expect(decodeAttributeValue(stored.valueType, stored.value)).toEqual(input);
    });

    it('should store undefined as null', () => {
        expect(encodeAttributeValue(undefined)).toEqual({ valueType: AttributeValueType.JSON, value: 'null' });
    });

    it('should store a number JSON cannot represent as a string', () => {
        expect(encodeAttributeValue(NaN)).toEqual({ valueType: AttributeValueType.STRING, value: 'NaN' });
    });

    it('should store a bigint and a RegExp as their string form', () => {
        expect(encodeAttributeValue(10n)).toEqual({ valueType: AttributeValueType.STRING, value: '10' });
        expect(encodeAttributeValue({ n: 10n })).toEqual({ valueType: AttributeValueType.JSON, value: '{"n":"10"}' });
        expect(encodeAttributeValue(/a+/)).toEqual({ valueType: AttributeValueType.STRING, value: '/a+/' });
    });

    it('should decode a row in place and leave a row without value alone', () => {
        expect(decodeAttributeRow({ valueType: 'number', value: '1' })).toEqual({ valueType: 'number', value: 1 });
        expect(decodeAttributeRow({ valueType: 'number' })).toEqual({ valueType: 'number' });
    });

    it('should leave an already decoded value alone', () => {
        expect(decodeAttributeValue(AttributeValueType.BOOLEAN, true)).toBe(true);
        expect(decodeAttributeValue(AttributeValueType.JSON, ['a'])).toEqual(['a']);
    });

    it('should store a string holding U+0000 as JSON', () => {
        const stored = encodeAttributeValue('a\0b');

        expect(stored).toEqual({ valueType: AttributeValueType.JSON, value: '"a\\u0000b"' });
        expect(stored.value.includes('\0')).toBe(false);
        expect(decodeAttributeValue(stored.valueType, stored.value)).toEqual('a\0b');
    });

    it('should store a string holding an unpaired surrogate as JSON', () => {
        for (const input of ['a\ud800b', 'a\udc00', '\ud800']) {
            const stored = encodeAttributeValue(input);

            expect(stored.valueType).toEqual(AttributeValueType.JSON);
            expect(stored.value.isWellFormed()).toBe(true);
            expect(decodeAttributeValue(stored.valueType, stored.value)).toEqual(input);
        }

        expect(encodeAttributeValue('a\ud83d\ude00b').valueType).toEqual(AttributeValueType.STRING);
    });

    it('should drop prototype keys from JSON', () => {
        const value = decodeAttributeValue(
            AttributeValueType.JSON,
            '{"__proto__":{"polluted":true},"constructor":{"prototype":{}},"kept":1}',
        ) as Record<string, unknown>;

        expect(Object.keys(value)).toEqual(['kept']);
        expect(({} as Record<string, unknown>).polluted).toBeUndefined();
    });

    it.each([
        ['"quoted"', 'quoted'],
        ['bare', 'bare'],
        ['true', true],
        ['123', 123],
        ['"123"', '123'],
        ['{"a":1}', { a: 1 }],
        ['null', null],
        ['undefined', null],
    ])('should infer the value of the untyped row %j', (stored, expected) => {
        expect(decodeAttributeValue(AttributeValueType.LEGACY, stored)).toEqual(expected);
    });

    it('should read a missing value as null', () => {
        expect(decodeAttributeValue(AttributeValueType.STRING, null)).toBeNull();
    });

    it('should read unknown types and unreadable JSON as text', () => {
        expect(decodeAttributeValue('date', '2026-01-01')).toEqual('2026-01-01');
        expect(decodeAttributeValue(AttributeValueType.JSON, '{oops')).toEqual('{oops');
    });

    it.each([
        'department',
        'app.theme',
        'oidc:sub',
        'x-request-id',
        '2fa',
        '_a',
        'tags.0',
        'x'.repeat(ATTRIBUTE_NAME_LENGTH_MAX),
    ])('should accept the key %s', (key) => {
        expect(isAttributeKeyValid(key)).toBe(true);
    });

    it.each([
        '',
        'a b',
        'a\n',
        'ä',
        '-a',
        'a-',
        ':a',
        '.a',
        'a.',
        'a..b',
        'a\\.b',
        'a[0]',
        '__proto__',
        'constructor',
        'a.prototype',
        'x'.repeat(ATTRIBUTE_NAME_LENGTH_MAX + 1),
    ])('should refuse the key %j', (key) => {
        expect(isAttributeKeyValid(key)).toBe(false);
    });

    it.each([
        [''],
        [0],
        [false],
        [[]],
        [{ a: null }],
        ['x'.repeat(ATTRIBUTE_VALUE_LENGTH_MAX)],
    ])('should accept the value %j', (value) => {
        expect(isAttributeValueValid(value)).toBe(true);
    });

    it.each([
        [null],
        [undefined],
        [() => 1],
        ['x'.repeat(ATTRIBUTE_VALUE_LENGTH_MAX + 1)],
    ])('should refuse the value %j', (value) => {
        expect(isAttributeValueValid(value)).toBe(false);
    });

    it('should measure the encoded text of a value against the bound', () => {
        expect(isAttributeValueValid('abc', 3)).toBe(true);
        expect(isAttributeValueValid('abcd', 3)).toBe(false);
        // ["a"]
        expect(isAttributeValueValid(['a'], 5)).toBe(true);
        expect(isAttributeValueValid(['a'], 4)).toBe(false);
    });
});
