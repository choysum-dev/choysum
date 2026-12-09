// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { normalizeFormTitleLabel } from './formTitleLabel';

test('normalizeFormTitleLabel: empty inputs', () => {
  expect(normalizeFormTitleLabel(null)).toBe('');
  expect(normalizeFormTitleLabel(undefined)).toBe('');
  expect(normalizeFormTitleLabel('')).toBe('');
  expect(normalizeFormTitleLabel('  ')).toBe('');
});

test('normalizeFormTitleLabel: string and translate map', () => {
  expect(normalizeFormTitleLabel('  Acme  ')).toBe('Acme');
  expect(normalizeFormTitleLabel({ zh_CN: '中文', en_US: 'EN' })).toBe('中文');
  expect(normalizeFormTitleLabel({ en_US: 'EN only' })).toBe('EN only');
});

test('normalizeFormTitleLabel: DisplayName / Name object', () => {
  expect(normalizeFormTitleLabel({ DisplayName: 'Partner', Id: 'x' })).toBe('Partner');
  expect(normalizeFormTitleLabel({ Name: 'Widget', Id: 'x' })).toBe('Widget');
});
