// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { buildLanguageFormatPreview } from './languageFormatPreview';

test('buildLanguageFormatPreview uses Language separators, dayjs tokens, and currency placement', () => {
  const preview = buildLanguageFormatPreview({
    DecimalSeparator: ',',
    ThousandSeparator: '.',
    Grouping: '[3,0]',
    DateFormat: 'DD/MM/YYYY',
    TimeFormat: 'HH:mm',
    FirstDayOfWeek: '1',
    CurrencySymbolPosition: 'after',
    CurrencySymbolSpacing: true,
  });
  expect(preview.number).toBe('1.234,56');
  expect(preview.date).toBe('02/01/2026');
  expect(preview.time).toBe('09:30');
  expect(preview.datetime).toBe('02/01/2026 09:30');
  expect(preview.currency).toBe('1.234,56 ¥');
});

test('buildLanguageFormatPreview falls back when the draft is empty', () => {
  const preview = buildLanguageFormatPreview({});
  expect(preview.number).toBe('1,234.56');
  expect(preview.date).toMatch(/2026/);
  expect(preview.currency).toContain('¥');
});

test('buildLanguageFormatPreview ignores a non-numeric first day of week', () => {
  const preview = buildLanguageFormatPreview({ FirstDayOfWeek: 'weekday' });
  expect(preview.date).toMatch(/2026/);
});

test('buildLanguageFormatPreview accepts a missing draft and blank first day', () => {
  expect(buildLanguageFormatPreview(null).number).toBe('1,234.56');
  expect(buildLanguageFormatPreview(undefined).currency).toContain('¥');
  expect(buildLanguageFormatPreview({ FirstDayOfWeek: '' }).date).toMatch(/2026/);
});

test('buildLanguageFormatPreview returns empty samples when formatting throws', () => {
  const preview = buildLanguageFormatPreview({
    FirstDayOfWeek: {
      valueOf() {
        throw new Error('bad first day');
      },
    },
  });
  expect(preview).toEqual({ number: '', date: '', time: '', datetime: '', currency: '' });
});
