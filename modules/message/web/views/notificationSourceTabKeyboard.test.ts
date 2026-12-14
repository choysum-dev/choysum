// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { nextSourceTabAfterKey } from './notificationSourceTabKeyboard';

test('nextSourceTabAfterKey ignores unrelated keys', () => {
  expect(nextSourceTabAfterKey('all', 'Enter')).toBeUndefined();
  expect(nextSourceTabAfterKey('all', 'Tab')).toBeUndefined();
});

test('nextSourceTabAfterKey moves with arrow keys and wraps', () => {
  expect(nextSourceTabAfterKey('all', 'ArrowRight')).toBe('comment');
  expect(nextSourceTabAfterKey('chat', 'ArrowRight')).toBe('all');
  expect(nextSourceTabAfterKey('all', 'ArrowLeft')).toBe('chat');
  expect(nextSourceTabAfterKey('comment', 'ArrowLeft')).toBe('all');
});

test('nextSourceTabAfterKey jumps to ends with Home and End', () => {
  expect(nextSourceTabAfterKey('comment', 'Home')).toBe('all');
  expect(nextSourceTabAfterKey('comment', 'End')).toBe('chat');
});

test('nextSourceTabAfterKey is undefined when already at target on Home/End', () => {
  expect(nextSourceTabAfterKey('all', 'Home')).toBeUndefined();
  expect(nextSourceTabAfterKey('chat', 'End')).toBeUndefined();
});