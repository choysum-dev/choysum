// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { createPinia, setActivePinia } from 'pinia';
import { useI18nStore } from '@/web/web/stores/i18nStore';
import { normalizeFormTitleLabel, pickRowPageTitle } from '@/web/web/components/view/formTitleLabel';

test('audit web shares formTitleLabel helpers with active locale preference', () => {
  setActivePinia(createPinia());
  useI18nStore().lang = 'en_US';
  expect(normalizeFormTitleLabel({ zh_CN: '中文', en_US: 'EN' })).toBe('EN');
  expect(normalizeFormTitleLabel({ DisplayName: 'Partner' })).toBe('Partner');
  expect(pickRowPageTitle({ Id: 'r1', DisplayName: '示例记录 10' })).toBe('示例记录 10');
  expect(pickRowPageTitle({ Id: 'r1', DisplayName: 'r1' })).toBe('');
});
