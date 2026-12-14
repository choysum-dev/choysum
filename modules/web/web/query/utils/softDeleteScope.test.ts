// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import {
  clearBrowseWithDeletedFlash,
  conditionMentionsDeletedAt,
  consumeBrowseWithDeleted,
  groupsMentionDeletedAt,
  markBrowseWithDeleted,
  resolveSoftDeleteOptions,
  softDeleteScopeFromOptions,
} from './softDeleteScope';

afterEach(() => {
  clearBrowseWithDeletedFlash();
});

test('conditionMentionsDeletedAt: leaf and nested And/Or/Not', () => {
  expect(conditionMentionsDeletedAt(undefined)).toBe(false);
  expect(conditionMentionsDeletedAt([])).toBe(false);
  expect(conditionMentionsDeletedAt(['Name', '=', 'ada'])).toBe(false);
  expect(conditionMentionsDeletedAt(['DeletedAt', 'is not', null])).toBe(true);
  expect(
    conditionMentionsDeletedAt({
      And: [
        ['IsActive', '=', true],
        ['DeletedAt', 'is not', null],
      ],
    })
  ).toBe(true);
  expect(
    conditionMentionsDeletedAt({
      Or: [['Name', '=', 'a'], { Not: ['DeletedAt', 'is', null] }],
    })
  ).toBe(true);
  expect(conditionMentionsDeletedAt({ And: [['Username', '=', 'x']] })).toBe(false);
});

test('groupsMentionDeletedAt: string and GroupBySpec with granularity', () => {
  expect(groupsMentionDeletedAt(undefined)).toBe(false);
  expect(groupsMentionDeletedAt([])).toBe(false);
  expect(groupsMentionDeletedAt(['CreatedAt'])).toBe(false);
  expect(groupsMentionDeletedAt(['DeletedAt'])).toBe(true);
  expect(groupsMentionDeletedAt(['DeletedAt:day'])).toBe(true);
  expect(groupsMentionDeletedAt([{ field: 'DeletedAt', granularity: 'month' }])).toBe(true);
  expect(groupsMentionDeletedAt([{ field: 'UpdatedAt' }])).toBe(false);
});

test('resolveSoftDeleteOptions: withDeleted only when DeletedAt is referenced', () => {
  expect(resolveSoftDeleteOptions({})).toBeUndefined();
  expect(resolveSoftDeleteOptions({ condition: ['Name', '=', 'x'] })).toBeUndefined();
  expect(resolveSoftDeleteOptions({ condition: ['DeletedAt', 'is not', null] })).toEqual({
    withDeleted: true,
  });
  expect(resolveSoftDeleteOptions({ groups: ['DeletedAt:year'] })).toEqual({ withDeleted: true });
  expect(softDeleteScopeFromOptions({ withDeleted: true })).toBe('withDeleted');
  expect(softDeleteScopeFromOptions(undefined)).toBeNull();
});

test('browseWithDeleted flash is one-shot', () => {
  markBrowseWithDeleted('  ');
  expect(consumeBrowseWithDeleted('')).toBe(false);
  markBrowseWithDeleted('u1');
  expect(consumeBrowseWithDeleted('u1')).toBe(true);
  expect(consumeBrowseWithDeleted('u1')).toBe(false);
});
