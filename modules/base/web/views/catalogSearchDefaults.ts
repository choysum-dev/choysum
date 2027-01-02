// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import type { QueryCondition } from '@/core/service/api/query';
import type { NamedFilter } from '@/web/web/query/types';
import { createTranslate } from '@/web/web/i18n';

type TranslateFn = (msgid: string) => string;

const { _t: catalogActiveOnlyTranslate } = createTranslate('base', {
  path: 'web/views/catalogSearchDefaults',
  location: 'catalogActiveOnlyDefaultFilter',
});

/** Catalog list preset: show active rows only. Default unselected so inactive rows stay visible. */
export function catalogActiveOnlyDefaultFilter(
  _t: TranslateFn = catalogActiveOnlyTranslate,
): NamedFilter {
  return {
    name: _t('Active only'),
    query: ['IsActive', '=', true] as unknown as QueryCondition<any>,
    selected: false,
  };
}
