// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import {
  formatCurrencyFromConfig,
  formatNumberFromConfig,
  overlayFromActiveLanguageRow,
  resolveFormatConfig,
} from '@/web/web/stores/i18nStore/languageFormat';
import { formatDateTime } from '@/web/web/stores/i18nStore/utils';

/** Fixed sample instant used by Language form previews. */
export const LANGUAGE_PREVIEW_SAMPLE = new Date(2026, 0, 2, 9, 30, 5);

export type LanguageFormatPreview = {
  number: string;
  date: string;
  time: string;
  datetime: string;
  currency: string;
};

function firstDayNumber(value: unknown): number | undefined {
  if (value == null || value === '') return undefined;
  const n = Number(value);
  return Number.isFinite(n) ? n : undefined;
}

/** Build live format samples from a Language form draft. Invalid patterns return empty strings. */
export function buildLanguageFormatPreview(formData: Record<string, unknown> | null | undefined): LanguageFormatPreview {
  const row = formData || {};
  try {
    const overlay = overlayFromActiveLanguageRow({
      ...row,
      FirstDayOfWeek: firstDayNumber(row.FirstDayOfWeek),
    });
    const resolved = resolveFormatConfig(overlay);
    const number = formatNumberFromConfig(1234.56, resolved.numberFormat, { digits: 2 });
    const date = formatDateTime(LANGUAGE_PREVIEW_SAMPLE, resolved.dateTimeFormat, { type: 'date' });
    const time = formatDateTime(LANGUAGE_PREVIEW_SAMPLE, resolved.dateTimeFormat, {
      type: 'time',
      isLong: true,
    });
    const datetime = `${date} ${time}`.trim();
    const currency = formatCurrencyFromConfig(1234.56, {
      ...resolved.numberFormat,
      symbol: '¥',
      position: overlay.CurrencySymbolPosition === 'after' ? 'after' : 'before',
      spacing: overlay.CurrencySymbolSpacing === true,
    });
    return { number, date, time, datetime, currency };
  } catch {
    return { number: '', date: '', time: '', datetime: '', currency: '' };
  }
}
