// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { flashRead, handoffCache } from './handoff';

test('flashRead: returns value once then removes from cache', () => {
  const id = `handoff-test-${Math.random().toString(36).slice(2)}`;
  const record = { Id: 'r1', Name: 'Acme' };
  handoffCache.set(id, record);
  expect(flashRead(id)).toEqual(record);
  expect(flashRead(id)).toBeUndefined();
  expect(handoffCache.has(id)).toBe(false);
});

test('flashRead: missing id returns undefined', () => {
  expect(flashRead('missing-handoff-id')).toBeUndefined();
});