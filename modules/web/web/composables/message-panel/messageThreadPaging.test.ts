// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import {
  THREAD_MAX_LIMIT,
  THREAD_PAGE_LIMIT,
  beforeCursorFromRow,
  prependUniqueMessages,
  reconcileNewestIntoHistory,
  roomForOlderMessages,
} from './messageThreadPaging';

test('chatThreadPaging: beforeCursorFromRow requires Id and CreatedAt', () => {
  expect(beforeCursorFromRow(undefined)).toBeNull();
  expect(beforeCursorFromRow({ Id: '  ', CreatedAt: '2024-01-01T00:00:00.000Z' })).toBeNull();
  expect(beforeCursorFromRow({ Id: 'm1', CreatedAt: null })).toBeNull();
  expect(beforeCursorFromRow({ Id: 'm1', CreatedAt: '' })).toBeNull();
  expect(beforeCursorFromRow({ Id: 'm1', CreatedAt: '   ' })).toBeNull();
  expect(beforeCursorFromRow({ Id: 'm1', CreatedAt: Number.NaN })).toBeNull();
  expect(beforeCursorFromRow({ Id: 'm1', CreatedAt: Number.POSITIVE_INFINITY })).toBeNull();
  expect(beforeCursorFromRow({ Id: 'm1', CreatedAt: new Date(Number.NaN) })).toBeNull();
  expect(beforeCursorFromRow({ Id: 'm1', CreatedAt: Number.MAX_VALUE })).toBeNull();
  expect(beforeCursorFromRow({ Id: 'm1', CreatedAt: `${'9'.repeat(400)}` })).toBeNull();
  expect(beforeCursorFromRow({ Id: 'm1', CreatedAt: '2024-01-01T00:00:00.000Z' })).toEqual({
    Id: 'm1',
    CreatedAt: '2024-01-01T00:00:00.000Z',
  });
  const epoch = Date.parse('2024-01-01T00:00:00.000Z');
  expect(beforeCursorFromRow({ Id: 'm2', CreatedAt: epoch })).toEqual({
    Id: 'm2',
    CreatedAt: '2024-01-01T00:00:00.000Z',
  });
  expect(beforeCursorFromRow({ Id: 'm3', CreatedAt: new Date(epoch) })).toEqual({
    Id: 'm3',
    CreatedAt: '2024-01-01T00:00:00.000Z',
  });
  expect(beforeCursorFromRow({ Id: 'm4', CreatedAt: String(epoch) })).toEqual({
    Id: 'm4',
    CreatedAt: '2024-01-01T00:00:00.000Z',
  });
});

test('chatThreadPaging: reconcileNewestIntoHistory ties on CreatedAt use Id order', () => {
  const existing = [
    { Id: 'a1', CreatedAt: 'not-a-date' },
    { Id: 'b2', CreatedAt: '2026-01-01T00:00:00.000Z' },
    { Id: 'c3', CreatedAt: '2026-01-01T00:00:00.000Z' },
  ];
  const newest = [{ Id: 'c3', CreatedAt: '2026-01-01T00:00:00.000Z' }];
  // Invalid CreatedAt sorts as 0 ms; equal timestamps keep older ids that compare below the tip.
  expect(reconcileNewestIntoHistory(newest, existing).map(row => row.Id)).toEqual(['a1', 'b2', 'c3']);
});

test('chatThreadPaging: prependUniqueMessages skips blanks, duplicates, and empty pages', () => {
  const existing = [
    { Id: 'n1', Body: 'a' },
    { Id: 'n2', Body: 'b' },
  ];
  expect(prependUniqueMessages([], existing)).toBe(existing);
  expect(
    prependUniqueMessages(
      [
        { Id: 'n1', Body: 'dup' },
        { Id: '  ', Body: 'blank' },
        { Id: 'n0', Body: 'older' },
      ],
      existing
    ).map(row => row.Id)
  ).toEqual(['n0', 'n1', 'n2']);
  expect(prependUniqueMessages([{ Id: 'n1', Body: 'only-dup' }], existing)).toBe(existing);
});

test('chatThreadPaging: roomForOlderMessages respects THREAD_MAX_LIMIT', () => {
  expect(THREAD_PAGE_LIMIT).toBe(40);
  expect(roomForOlderMessages(0)).toBe(THREAD_MAX_LIMIT);
  expect(roomForOlderMessages(THREAD_MAX_LIMIT)).toBe(0);
  expect(roomForOlderMessages(THREAD_MAX_LIMIT - 5)).toBe(5);
  expect(roomForOlderMessages(-1)).toBe(THREAD_MAX_LIMIT);
});

test('chatThreadPaging: reconcileNewestIntoHistory keeps older pages when tip refreshes', () => {
  const existing = [
    { Id: 'm1', CreatedAt: '2026-01-01T00:00:00.000Z' },
    { Id: 'm2', CreatedAt: '2026-01-02T00:00:00.000Z' },
    { Id: 'm3', CreatedAt: '2026-01-03T00:00:00.000Z' },
  ];
  const newest = [
    { Id: 'm2', CreatedAt: '2026-01-02T00:00:00.000Z' },
    { Id: 'm3', CreatedAt: '2026-01-03T00:00:00.000Z' },
    { Id: 'm4', CreatedAt: '2026-01-04T00:00:00.000Z' },
  ];
  expect(reconcileNewestIntoHistory(newest, existing).map(row => row.Id)).toEqual([
    'm1',
    'm2',
    'm3',
    'm4',
  ]);
  expect(reconcileNewestIntoHistory([], existing)).toBe(existing);
  expect(reconcileNewestIntoHistory(newest, []).map(row => row.Id)).toEqual(['m2', 'm3', 'm4']);

  const hugeExisting = Array.from({ length: THREAD_MAX_LIMIT }, (_, i) => ({
    Id: `h${i}`,
    CreatedAt: new Date(Date.UTC(2026, 1, 1, 0, 0, i)).toISOString(),
  }));
  const tip = [
    { Id: `h${THREAD_MAX_LIMIT - 1}`, CreatedAt: hugeExisting[THREAD_MAX_LIMIT - 1]!.CreatedAt },
    { Id: 'h-new', CreatedAt: new Date(Date.UTC(2026, 1, 1, 0, 0, THREAD_MAX_LIMIT)).toISOString() },
  ];
  const merged = reconcileNewestIntoHistory(tip, hugeExisting);
  expect(merged.length).toBe(THREAD_MAX_LIMIT);
  expect(merged[merged.length - 1]?.Id).toBe('h-new');
  expect(merged.some(row => row.Id === 'h0')).toBe(false);
});
