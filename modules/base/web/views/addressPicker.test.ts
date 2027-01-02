// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { cityPickerCondition, relationId, statePickerCondition } from './addressPicker';

test('relationId reads strings, numbers, and ManyToOne objects', () => {
  expect(relationId(null)).toBe('');
  expect(relationId('  cn  ')).toBe('cn');
  expect(relationId(12)).toBe('12');
  expect(relationId({ Id: 'c-cn' })).toBe('c-cn');
  expect(relationId({ Name: 'China' })).toBe('');
  expect(relationId(true)).toBe('');
});

test('state and city picker conditions follow country and state', () => {
  expect(statePickerCondition({})).toEqual(['CountryId', '=', '']);
  expect(cityPickerCondition({ CountryId: 'c-cn', StateId: 's-gd' })).toEqual({
    And: [
      ['CountryId', '=', 'c-cn'],
      ['StateId', '=', 's-gd'],
    ],
  });
});
