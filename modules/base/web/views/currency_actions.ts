// SPDX-FileCopyrightText: 2026-present Brian Wang <wangbuke@gmail.com>
// SPDX-License-Identifier: Apache-2.0

import { defineModelActions } from '@/core/web/resource';
import { createTranslate } from '@/web/web/i18n';

const { _lt } = createTranslate('base', { scope: 'web/views/CurrencyFormView' });

/** Standard CRUD action ids for base.Currency list/form views. */
export const currencyActions = defineModelActions('base.Currency', {
  entityTitle: _lt('Currency'),
});
