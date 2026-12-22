/*
 * Copyright (c) 2026.
 * Author Peter Placzek (tada5hi)
 * For the full copyright and license information,
 * view the LICENSE file that was distributed with this source code.
 */

import { describe, expect, it } from 'vitest';
import { isUUID } from '../../src';

describe('src/id', () => {
    it.each([
        ['nil', '00000000-0000-0000-0000-000000000000'],
        ['v1', 'c232ab00-9414-11ec-b3c8-9f6bdeced846'],
        ['v4', '919108f7-52d1-4320-9bac-f847db4148a8'],
        ['v7', '017f22e2-79b0-7cc3-98c4-dc0c0c07398f'],
        ['v9', '919108f7-52d1-9320-9bac-f847db4148a8'],
        ['max', 'ffffffff-ffff-ffff-ffff-ffffffffffff'],
        ['variant c (GUID)', '919108f7-52d1-4320-cbac-f847db4148a8'],
        ['upper case', '919108F7-52D1-4320-9BAC-F847DB4148A8'],
    ])('should accept a %s uuid', (_name, input) => {
        expect(isUUID(input)).toBe(true);
    });

    it.each([
        [''],
        ['admin'],
        ['919108f752d143209bacf847db4148a8'],
        ['919108f7-52d1-4320-9bac-f847db4148a'],
        ['919108g7-52d1-4320-9bac-f847db4148a8'],
        ['919108f7-52d1-4320-9bac-f847db4148a8 '],
        ['919108f7-52d1-4320-9bac-f847db4148a8\n'],
        ['x919108f7-52d1-4320-9bac-f847db4148a8'],
        [['919108f7-52d1-4320-9bac-f847db4148a8']],
        [1],
        [null],
        [undefined],
    ])('should refuse %j', (input) => {
        expect(isUUID(input)).toBe(false);
    });
});
