// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import {
  clearBrowseWithDeletedFlash,
  conditionMentionsDeletedAt,
  consumeBrowseWithDeleted,
  ensureDeletedAtInFieldSelection,
  groupsMentionDeletedAt,
  isDeletedSideQuery,
  isRecordSoftDeleted,
  markBrowseWithDeleted,
  resolveSoftDeleteOptions,
  selectionIncludesSoftDeleted,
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

test('isDeletedSideQuery: live-only vs deleted-side vs groupBy', () => {
  expect(isDeletedSideQuery({})).toBe(false);
  expect(isDeletedSideQuery({ condition: ['Name', '=', 'x'] })).toBe(false);
  expect(isDeletedSideQuery({ condition: ['DeletedAt', 'is', null] })).toBe(false);
  expect(isDeletedSideQuery({ condition: ['DeletedAt', '=', null] })).toBe(false);
  expect(isDeletedSideQuery({ condition: ['DeletedAt', 'is not', null] })).toBe(true);
  expect(isDeletedSideQuery({ condition: ['DeletedAt', '!=', null] })).toBe(true);
  expect(
    isDeletedSideQuery({
      condition: ['DeletedAt', '>=', '2024-01-01T00:00:00.000Z'],
    })
  ).toBe(true);
  expect(
    isDeletedSideQuery({
      condition: {
        And: [
          ['IsActive', '=', true],
          ['DeletedAt', 'is', null],
        ],
      },
    })
  ).toBe(false);
  expect(
    isDeletedSideQuery({
      condition: {
        And: [
          ['Name', '=', 'a'],
          ['DeletedAt', 'is not', null],
        ],
      },
    })
  ).toBe(true);
  expect(isDeletedSideQuery({ condition: { Not: ['DeletedAt', 'is', null] } })).toBe(true);
  expect(isDeletedSideQuery({ condition: { Not: ['DeletedAt', 'is not', null] } })).toBe(false);
  // Negated concrete comparisons stay deleted-side (fail closed for Restore UI).
  expect(
    isDeletedSideQuery({ condition: { Not: ['DeletedAt', '>=', '2024-01-01T00:00:00.000Z'] } })
  ).toBe(true);
  expect(isDeletedSideQuery({ groups: ['DeletedAt:day'] })).toBe(true);
});

test('isRecordSoftDeleted and selectionIncludesSoftDeleted', () => {
  expect(isRecordSoftDeleted(null)).toBe(false);
  expect(isRecordSoftDeleted({ Id: '1' })).toBe(false);
  expect(isRecordSoftDeleted({ Id: '1', DeletedAt: null })).toBe(false);
  expect(isRecordSoftDeleted({ Id: '1', DeletedAt: '' })).toBe(false);
  expect(isRecordSoftDeleted({ Id: '1', DeletedAt: '2024-01-01T00:00:00.000Z' })).toBe(true);
  expect(isRecordSoftDeleted({ kind: 'record', payload: { Id: '1', DeletedAt: new Date() } })).toBe(
    true
  );
  expect(selectionIncludesSoftDeleted([])).toBe(false);
  expect(selectionIncludesSoftDeleted([{ Id: 'a' }, { Id: 'b', DeletedAt: null }])).toBe(false);
  expect(
    selectionIncludesSoftDeleted([{ Id: 'a' }, { type: 'record', record: { Id: 'b', DeletedAt: 1 } }])
  ).toBe(true);
});

test('ensureDeletedAtInFieldSelection merges DeletedAt', () => {
  expect(ensureDeletedAtInFieldSelection(undefined)).toEqual({ DeletedAt: true });
  expect(ensureDeletedAtInFieldSelection(['Id', 'Name'])).toEqual(['Id', 'Name', 'DeletedAt']);
  expect(ensureDeletedAtInFieldSelection(['Id', 'DeletedAt'])).toEqual(['Id', 'DeletedAt']);
  expect(ensureDeletedAtInFieldSelection({ Id: true, Name: true })).toEqual({
    Id: true,
    Name: true,
    DeletedAt: true,
  });
  expect(ensureDeletedAtInFieldSelection({ Id: true, DeletedAt: true })).toEqual({
    Id: true,
    DeletedAt: true,
  });
  // Non-array / non-object selections pass through unchanged.
  expect(ensureDeletedAtInFieldSelection('Id' as any)).toBe('Id');
});

test('softDeleteScope edge leaves: non-string field heads, blank groups, unknown ops', () => {
  expect(conditionMentionsDeletedAt([42, '=', true] as any)).toBe(false);
  expect(conditionMentionsDeletedAt([{ And: [['DeletedAt', 'is not', null]] }])).toBe(true);
  expect(conditionMentionsDeletedAt({ Foo: 1 } as any)).toBe(false);
  expect(groupsMentionDeletedAt(['   '])).toBe(false);
  expect(groupsMentionDeletedAt([{ field: '' }])).toBe(false);
  expect(isDeletedSideQuery({ condition: ['DeletedAt', 'in', ['2024-01-01']] })).toBe(true);
  expect(isDeletedSideQuery({ condition: ['DeletedAt', 'like', '%2024%'] })).toBe(true);
  expect(isDeletedSideQuery({ condition: ['DeletedAt', 'weird-op', null] })).toBe(true);
  expect(isDeletedSideQuery({ condition: { Or: [['DeletedAt', 'is not', null]] } })).toBe(true);
  expect(isDeletedSideQuery({ condition: { OnlyFoo: true } as any })).toBe(false);
  expect(conditionMentionsDeletedAt([[null as any, '=', 1] as any])).toBe(false);
  expect(isRecordSoftDeleted({ type: 'record', record: null })).toBe(false);
  expect(isRecordSoftDeleted({ payload: { Id: '1', DeletedAt: 'x' } })).toBe(true);
});
