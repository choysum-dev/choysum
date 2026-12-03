// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { buildQueryUpdatePayload } from './payload';
import type { GroupBySpec } from '@/web/web/query/types';

test('buildQueryUpdatePayload: trims keyword and normalizes empty groups', () => {
  const payload = buildQueryUpdatePayload('  hello  ', [], []);
  expect(payload.keyword).toBe('hello');
  expect(payload.appliedFilters).toEqual([]);
  expect(payload.appliedGroups).toBeUndefined();
});

test('buildQueryUpdatePayload: explicitGroups keeps empty array', () => {
  const payload = buildQueryUpdatePayload(undefined, undefined, [], { explicitGroups: true });
  expect(payload.appliedGroups).toEqual([]);
});

test('buildQueryUpdatePayload: non-empty groups are preserved', () => {
  const groups: Array<GroupBySpec> = [{ field: 'Status' }];
  const payload = buildQueryUpdatePayload('', [{ id: 'g', logic: 'And', children: [] }], groups);
  expect(payload.appliedGroups).toEqual(groups);
});
