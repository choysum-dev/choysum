// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { isChoyNotificationBellLiveMode } from './choyNotificationBellMode';

test('isChoyNotificationBellLiveMode: omitted count uses inbox engine', () => {
  expect(isChoyNotificationBellLiveMode(undefined)).toBe(true);
});

test('isChoyNotificationBellLiveMode: explicit count uses chrome badge', () => {
  expect(isChoyNotificationBellLiveMode(0)).toBe(false);
  expect(isChoyNotificationBellLiveMode(3)).toBe(false);
});
