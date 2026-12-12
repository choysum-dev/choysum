// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { messageIsSameOrAfter, messageTimeMs } from '../_thread_seen';

test('messageTimeMs reads Date and parseable timestamps', () => {
  expect(messageTimeMs(new Date('2026-01-02T00:00:00Z'))).toBe(Date.parse('2026-01-02T00:00:00Z'));
  expect(messageTimeMs('2026-01-02T00:00:00Z')).toBe(Date.parse('2026-01-02T00:00:00Z'));
  expect(messageTimeMs('not-a-date')).toBe(0);
  expect(messageTimeMs(new Date('invalid'))).toBe(0);
});

test('messageIsSameOrAfter compares CreatedAt then Id', () => {
  const earlier = { Id: 'b', CreatedAt: '2026-01-01T00:00:00Z' };
  const later = { Id: 'a', CreatedAt: '2026-01-02T00:00:00Z' };
  expect(messageIsSameOrAfter(later, earlier)).toBe(true);
  expect(messageIsSameOrAfter(earlier, later)).toBe(false);
  expect(messageIsSameOrAfter({ Id: 'b', CreatedAt: earlier.CreatedAt }, earlier)).toBe(true);
  expect(messageIsSameOrAfter({ Id: 'a', CreatedAt: earlier.CreatedAt }, earlier)).toBe(false);
  expect(messageIsSameOrAfter(earlier, earlier)).toBe(true);
});
