// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { normalizeRecordDisplayLabel, pickRecordDisplayLabel } from './record_display_label';

test('normalizeRecordDisplayLabel unwraps translate maps and strings', async () => {
  expect(normalizeRecordDisplayLabel(null)).toBe('');
  expect(normalizeRecordDisplayLabel('  Hello  ')).toBe('Hello');
  expect(normalizeRecordDisplayLabel({ zh_CN: '中文', en_US: 'EN' })).toBe('中文');
  expect(normalizeRecordDisplayLabel({ en_US: 'EN only' })).toBe('EN only');

  const { withContext } = await import('@/core/service/runtime/context');
  await withContext({ lang: 'en_US' }, async () => {
    expect(normalizeRecordDisplayLabel({ zh_CN: '中文', en_US: 'EN' })).toBe('EN');
  });
});

test('pickRecordDisplayLabel skips id-only DisplayName then uses Title/NameChar', () => {
  expect(pickRecordDisplayLabel({ DisplayName: 'r1', Title: 'Human' }, 'r1')).toBe('Human');
  expect(
    pickRecordDisplayLabel(
      { DisplayName: 'r1', Title: { zh_CN: '示例记录 08', en_US: 'Sample 08' } },
      'r1'
    )
  ).toBe('示例记录 08');
  expect(pickRecordDisplayLabel({ DisplayName: 'r1', NameChar: 'Virt Lines' }, 'r1')).toBe('Virt Lines');
  expect(pickRecordDisplayLabel({ DisplayName: 'Nice' }, 'r1')).toBe('Nice');
  expect(pickRecordDisplayLabel({ DisplayName: 'r1' }, 'r1')).toBeNull();
});
