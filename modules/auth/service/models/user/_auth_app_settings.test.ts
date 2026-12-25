// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import {
  parseEnabledFlag,
  parsePositiveIntSetting,
  DEFAULT_PASSWORD_MIN_LENGTH,
  DEFAULT_USERNAME_MIN_LENGTH,
} from './_auth_app_settings';

test('parseEnabledFlag: only 1 is on', () => {
  expect(parseEnabledFlag('1', '1')).toBe(true);
  expect(parseEnabledFlag('0', '1')).toBe(false);
  expect(parseEnabledFlag('true', '1')).toBe(false);
  expect(parseEnabledFlag('', '1')).toBe(false);
  expect(parseEnabledFlag(null, '1')).toBe(true);
});

test('parsePositiveIntSetting: keeps positive integers and falls back otherwise', () => {
  expect(parsePositiveIntSetting('8', DEFAULT_PASSWORD_MIN_LENGTH)).toBe(8);
  expect(parsePositiveIntSetting('0', DEFAULT_PASSWORD_MIN_LENGTH)).toBe(DEFAULT_PASSWORD_MIN_LENGTH);
  expect(parsePositiveIntSetting('6abc', DEFAULT_USERNAME_MIN_LENGTH)).toBe(DEFAULT_USERNAME_MIN_LENGTH);
  expect(parsePositiveIntSetting('', DEFAULT_USERNAME_MIN_LENGTH)).toBe(DEFAULT_USERNAME_MIN_LENGTH);
});
