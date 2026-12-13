// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import {
  THREAD_MAX_LIMIT,
  THREAD_PAGE_LIMIT,
  beforeCursorFromRow,
  prependUniqueMessages,
  roomForOlderMessages,
} from './chatThreadPaging';

test('chatThreadPaging: beforeCursorFromRow requires Id and CreatedAt', () => {
  expect(beforeCursorFromRow(undefined)).toBeNull();
  expect(beforeCursorFromRow({ Id: '  ', CreatedAt: '2024-01-01T00:00:00.000Z' })).toBeNull();
  expect(beforeCursorFromRow({ Id: 'm1', CreatedAt: null })).toBeNull();
  expect(beforeCursorFromRow({ Id: 'm1', CreatedAt: '' })).toBeNull();
  expect(beforeCursorFromRow({ Id: 'm1', CreatedAt: '2024-01-01T00:00:00.000Z' })).toEqual({
    Id: 'm1',
    CreatedAt: '2024-01-01T00:00:00.000Z',
  });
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
