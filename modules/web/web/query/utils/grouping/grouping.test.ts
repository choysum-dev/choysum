// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { formatGroupItemForDisplay, parseGbString } from './format';
import { getGroupKeyAliases, normalizeGroupby } from './normalize';

test('normalizeGroupby: string with known granularity splits field and gran', () => {
  expect(normalizeGroupby('CreatedAt:month')).toEqual([{ field: 'CreatedAt', granularity: 'month' }]);
});

test('normalizeGroupby: unknown string granularity drops suffix and keeps base field only', () => {
  // normalizeGroupby splits on ':' then discards unknown gran; parseGbString keeps the raw string.
  expect(normalizeGroupby('Foo:bar')).toEqual([{ field: 'Foo' }]);
});

test('normalizeGroupby: object spec copies alias and embedded granularity in field', () => {
  expect(normalizeGroupby({ field: 'DueAt:week', alias: 'due_week' })).toEqual([
    { field: 'DueAt', granularity: 'week', alias: 'due_week' },
  ]);
});

test('getGroupKeyAliases: prefers alias over field name', () => {
  expect(
    getGroupKeyAliases([
      { field: 'Status', alias: 'st' },
      { field: 'Priority' },
    ])
  ).toEqual(['st', 'Priority']);
});

test('parseGbString: unknown granularity keeps the original colon-joined string as field', () => {
  expect(parseGbString('X:unknown')).toEqual({ field: 'X:unknown' });
});

test('formatGroupItemForDisplay: appends granularity label when map provides one', () => {
  const labels = { month: 'Month' };
  expect(formatGroupItemForDisplay('CreatedAt:month', labels)).toBe('CreatedAt · Month');
  expect(formatGroupItemForDisplay({ field: 'DueAt', granularity: 'week' }, { week: 'Week' })).toBe('DueAt · Week');
});