// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import type { QueryCondition } from '@/core/service/api/query';

/** Read a ManyToOne Id from a form draft value. */
export function relationId(value: unknown): string {
  if (value == null) return '';
  if (typeof value === 'string' || typeof value === 'number') return String(value).trim();
  if (typeof value === 'object' && 'Id' in (value as Record<string, unknown>)) {
    return String((value as { Id?: unknown }).Id ?? '').trim();
  }
  return '';
}

/** Limit state options to the selected country; empty country matches no rows. */
export function statePickerCondition(formData: Record<string, unknown> | undefined): QueryCondition<any> {
  const countryId = relationId(formData?.CountryId);
  if (!countryId) return ['CountryId', '=', ''] as unknown as QueryCondition<any>;
  return {
    And: [
      ['IsActive', '=', true],
      ['CountryId', '=', countryId],
    ],
  } as unknown as QueryCondition<any>;
}

/** Limit city options to the selected country and, when set, state. */
export function cityPickerCondition(formData: Record<string, unknown> | undefined): QueryCondition<any> {
  const countryId = relationId(formData?.CountryId);
  const stateId = relationId(formData?.StateId);
  if (!countryId) return ['CountryId', '=', ''] as unknown as QueryCondition<any>;
  const parts: QueryCondition<any>[] = [
    ['IsActive', '=', true] as unknown as QueryCondition<any>,
    ['CountryId', '=', countryId] as unknown as QueryCondition<any>,
  ];
  if (stateId) parts.push(['StateId', '=', stateId] as unknown as QueryCondition<any>);
  return { And: parts };
}
