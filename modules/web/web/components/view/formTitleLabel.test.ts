// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { createPinia, setActivePinia } from 'pinia';
import { useI18nStore } from '@/web/web/stores/i18nStore';
import { ensureRowDisplayName, normalizeFormTitleLabel, pickRowPageTitle } from './formTitleLabel';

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

test('normalizeFormTitleLabel: prefers active i18n lang for translate maps', () => {
  setActivePinia(createPinia());
  const i18n = useI18nStore();
  i18n.lang = 'en_US';
  expect(normalizeFormTitleLabel({ zh_CN: '中文', en_US: 'EN' })).toBe('EN');
});

test('normalizeFormTitleLabel: DisplayName / Name object', () => {
  expect(normalizeFormTitleLabel({ DisplayName: 'Partner', Id: 'x' })).toBe('Partner');
  expect(normalizeFormTitleLabel({ Name: 'Widget', Id: 'x' })).toBe('Widget');
});

test('normalizeFormTitleLabel: falls back to first scalar map value', () => {
  // Prefer-key miss: skip nested objects, then take the first non-empty scalar.
  expect(normalizeFormTitleLabel({ nested: { zh_CN: 'skip' }, custom: '  Fallback  ' })).toBe(
    'Fallback'
  );
  expect(normalizeFormTitleLabel({ a: null, b: 'ok' })).toBe('ok');
  expect(normalizeFormTitleLabel({ nested: { zh_CN: 'skip' }, blank: '  ' })).toBe('');
  expect(normalizeFormTitleLabel({})).toBe('');
});

test('pickRowPageTitle: prefers DisplayName then Name/Title', () => {
  expect(pickRowPageTitle(null)).toBe('');
  expect(pickRowPageTitle({ DisplayName: '示例记录 10', Name: 'n' })).toBe('示例记录 10');
  expect(pickRowPageTitle({ DisplayName: 'r1', Title: { zh_CN: '标题' }, Id: 'r1' })).toBe('标题');
  expect(pickRowPageTitle({ NameChar: '记录-01' })).toBe('记录-01');
  expect(pickRowPageTitle({ Id: 'only-id', DisplayName: 'only-id' })).toBe('');
  expect(pickRowPageTitle({ Username: 'alice' })).toBe('alice');
});

test('ensureRowDisplayName: fills blank DisplayName from Name', () => {
  expect(ensureRowDisplayName({ Id: 'r1', Name: 'Terminology Editor' })).toEqual({
    Id: 'r1',
    Name: 'Terminology Editor',
    DisplayName: 'Terminology Editor',
  });
  expect(ensureRowDisplayName({ Id: 'r1', DisplayName: 'Keep', Name: 'Other' })).toEqual({
    Id: 'r1',
    DisplayName: 'Keep',
    Name: 'Other',
  });
  expect(ensureRowDisplayName({ Id: 'r1' })).toEqual({ Id: 'r1' });
});
